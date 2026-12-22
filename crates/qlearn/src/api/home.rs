//! The server before a course is open: the home page.
//!
//! `qlearn` with no slug starts here. The learner starts a course or opens
//! one of `.learn/` in the page, and the server then serves that course
//! until it stops, as `qlearn <slug>` does. The port, the token and the
//! events stay the same, so an agent that waits hears of the course.

use std::sync::{Arc, OnceLock};

use axum::extract::rejection::{JsonRejection, PathRejection, QueryRejection};
use axum::extract::{Path, Query, Request, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router, middleware};
use time::OffsetDateTime;
use tokio::sync::Mutex;
use tower::ServiceExt;

use super::{ApiError, AppState, EventsQuery, auth};
use crate::events::Events;
use crate::model::{Batch, Course, CourseStart, Detail, EventKind, Session, StartedCourse};
use crate::root::Root;
use crate::store::Store;

/// The longest subject that the page takes. It is the title of the course.
const SUBJECT: usize = 200;

#[derive(Clone)]
struct Home {
    keys: auth::Keys,
    root: Root,
    store: Arc<Store>,
    events: Arc<Events>,
    /// The routes of the course, once the learner has picked one.
    opened: Arc<OnceLock<Router>>,
    /// Held while a course opens, so that two tabs cannot open two.
    opening: Arc<Mutex<()>>,
}

/// The routes of the home page, then those of the course that the learner
/// opens there.
pub fn app(root: Root, store: Store, token: String, port: u16) -> (Router, Arc<Events>) {
    let events = Arc::new(Events::default());
    let home = Home {
        keys: auth::Keys::new(token, port),
        root,
        store: Arc::new(store),
        events: events.clone(),
        opened: Arc::default(),
        opening: Arc::default(),
    };
    let opened = home.opened.clone();
    let before = Router::new()
        .route("/api/session", get(session))
        .route("/api/events", get(wait_events))
        .route("/api/courses", post(start))
        .route("/api/courses/{slug}/open", post(open))
        .method_not_allowed_fallback(super::method_not_allowed)
        .fallback(other)
        .layer(middleware::from_fn_with_state(
            home.keys.clone(),
            auth::guard,
        ))
        .layer(middleware::from_fn(super::timed))
        .with_state(home);

    let app = Router::new().fallback(move |request: Request| {
        let routes = opened.get().unwrap_or(&before).clone();
        async move {
            match routes.oneshot(request).await {
                Ok(response) => response,
                Err(never) => match never {},
            }
        }
    });
    (app, events)
}

async fn session(State(home): State<Home>) -> Result<Json<Session>, ApiError> {
    Ok(Json(Session {
        course: None,
        courses: Some(home.store.entries()?),
        current: None,
        version: crate::version::LONG.to_owned(),
        choices: Vec::new(),
        choices_error: None,
        server: home.events.server().to_owned(),
    }))
}

async fn wait_events(
    State(home): State<Home>,
    query: Result<Query<EventsQuery>, QueryRejection>,
) -> Result<Json<Batch>, ApiError> {
    super::hold_events(&home.events, query).await
}

/// The interface, and a refusal for each route that needs a course.
async fn other(uri: axum::http::Uri) -> Result<Response, ApiError> {
    if uri.path().starts_with("/api/") {
        return Err(ApiError::no_course());
    }
    Ok(super::interface(uri).await)
}

/// Create the course that the learner describes in the page, and open it.
async fn start(
    State(home): State<Home>,
    body: Result<Json<CourseStart>, JsonRejection>,
) -> Result<Json<StartedCourse>, ApiError> {
    let Json(start) = body.map_err(super::bad_json)?;
    // One line: the subject is the title of the course.
    let subject = start.subject.split_whitespace().collect::<Vec<_>>();
    let subject = subject.join(" ");
    if subject.is_empty() {
        return Err(ApiError::bad_request(
            "the subject is empty: say what you want to learn".to_owned(),
        ));
    }
    if subject.chars().count() > SUBJECT {
        return Err(ApiError::bad_request(format!(
            "the subject is longer than {SUBJECT} characters: shorten it, and put the rest \
             in the goal"
        )));
    }

    let _opening = home.opening.lock().await;
    home.check_closed()?;
    let slug = home.store.free_slug(&subject);
    let mut course = Course::new(&slug, OffsetDateTime::now_utc());
    course.title = subject;
    course.goal = start.goal.trim().to_owned();
    course.profile = start.profile();
    course.quiz_mode = start.quiz_mode;
    home.store.save(&course)?;

    home.enter(course).map(Json)
}

/// Open a course of `.learn/`.
async fn open(
    State(home): State<Home>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Json<StartedCourse>, ApiError> {
    let Path(slug) = path.map_err(super::bad_path)?;

    let _opening = home.opening.lock().await;
    home.check_closed()?;
    // Looked up in the list, so an address never names a path outside
    // `.learn/`.
    if !home.store.slugs()?.contains(&slug) {
        return Err(ApiError::not_found(format!(
            ".learn/ holds no course {slug}"
        )));
    }
    let course = home
        .store
        .load(&slug)?
        .ok_or_else(|| ApiError::not_found(format!(".learn/ holds no course {slug}")))?;

    home.enter(course).map(Json)
}

impl Home {
    fn check_closed(&self) -> Result<(), ApiError> {
        match self.opened.get() {
            Some(_) => Err(ApiError::course_open()),
            None => Ok(()),
        }
    }

    /// Serve `course` from now on, and tell the agent.
    fn enter(&self, mut course: Course) -> Result<StartedCourse, ApiError> {
        super::settle(&self.store, &mut course)?;
        let current = self.store.current(&course)?;
        let started = StartedCourse {
            slug: course.slug.clone(),
            title: course.title.clone(),
            goal: course.goal.clone(),
            profile: course.profile.clone(),
            quiz_mode: course.quiz_mode,
            status: course.status,
        };

        let state = AppState {
            events: self.events.clone(),
            ..AppState::new(
                self.root.clone(),
                self.store.clone(),
                course,
                current,
                self.keys.token.to_string(),
                self.keys.port,
            )
        };
        // Set under `opening`, and only once.
        let _ = self.opened.set(super::app(state));
        // After the routes: an agent that hears of the course may write to
        // it at once.
        let detail = Detail::Start {
            course: started.clone(),
        };
        self.events.request(EventKind::Start, None, None, detail);

        Ok(started)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{StatusCode, header};
    use serde_json::{Value, json};

    const TOKEN: &str = "0123456789abcdef";
    const PORT: u16 = 7420;

    fn home(dir: &tempfile::TempDir) -> Router {
        let store = Store::at(dir.path()).refusing(["list".to_owned()]);
        let root = Root::Repository(crate::git::exec::Git::at(dir.path()));
        app(root, store, TOKEN.to_owned(), PORT).0
    }

    async fn send(app: &Router, method: &str, uri: &str, body: Value) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .header(
                header::COOKIE,
                format!("{}={TOKEN}", auth::cookie_name(PORT)),
            )
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn raft() -> Value {
        json!({ "subject": "  Raft:\n the élection ", "goal": "Review a change.",
                "level": "theory", "length": "short", "quizMode": "current" })
    }

    fn old(dir: &tempfile::TempDir, slug: &str) {
        let at = OffsetDateTime::from_unix_timestamp(1_767_225_600).unwrap();
        Store::at(dir.path()).open(Some(slug), at).unwrap();
    }

    #[tokio::test]
    async fn the_session_lists_the_courses_and_names_none() {
        let dir = tempfile::tempdir().unwrap();
        old(&dir, "paxos");
        let (status, mut body) = send(&home(&dir), "GET", "/api/session", Value::Null).await;

        assert_eq!(status, StatusCode::OK);
        body["version"] = json!("VERSION");
        body["server"] = json!("SERVER");
        insta::assert_json_snapshot!("home_session", body);
    }

    #[tokio::test]
    async fn a_course_started_in_the_page_reaches_the_agent() {
        let dir = tempfile::tempdir().unwrap();
        let app = home(&dir);

        let (status, started) = send(&app, "POST", "/api/courses", raft()).await;
        assert_eq!(status, StatusCode::OK, "{started}");
        insta::assert_json_snapshot!("home_started", started);

        // The same address serves the course now.
        let (_, session) = send(&app, "GET", "/api/session", Value::Null).await;
        assert_eq!(session["course"]["title"], "Raft: the élection");
        assert_eq!(session["course"]["status"], "new");
        assert!(session.get("courses").is_none(), "{session}");
        assert!(
            dir.path()
                .join(".learn/raft-the-election/course.json")
                .is_file()
        );

        // An agent that comes later still gets the request, with its detail.
        let (_, batch) = send(&app, "GET", "/api/events?after=0&who=agent", Value::Null).await;
        assert_eq!(batch["events"][0]["kind"], "start", "{batch}");
        assert_eq!(batch["events"][0]["detail"]["course"], started);
        assert_eq!(batch["server"], session["server"]);
        let read: Batch = serde_json::from_value(batch).unwrap();
        assert!(matches!(read.events[0].detail, Some(Detail::Start { .. })));
    }

    /// The page waits on the events of the home page while another tab
    /// starts the course.
    #[tokio::test]
    async fn a_wait_opened_on_the_home_page_hears_of_the_course() {
        let dir = tempfile::tempdir().unwrap();
        let app = home(&dir);
        let waiting = tokio::spawn({
            let app = app.clone();
            async move { send(&app, "GET", "/api/events?after=0&who=page", Value::Null).await }
        });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;

        send(&app, "POST", "/api/courses", raft()).await;

        let (_, batch) = waiting.await.unwrap();
        assert_eq!(batch["events"][0]["kind"], "start", "{batch}");
        assert!(batch["events"][0].get("detail").is_none(), "{batch}");
    }

    #[tokio::test]
    async fn a_course_of_the_store_opens() {
        let dir = tempfile::tempdir().unwrap();
        old(&dir, "paxos");
        let app = home(&dir);

        let (status, body) = send(&app, "POST", "/api/courses/raft/open", Value::Null).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        let (status, body) = send(&app, "POST", "/api/courses/..%2Fx/open", Value::Null).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

        let (status, body) = send(&app, "POST", "/api/courses/paxos/open", Value::Null).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["slug"], "paxos");
    }

    #[tokio::test]
    async fn a_second_course_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        old(&dir, "paxos");
        let app = home(&dir);
        send(&app, "POST", "/api/courses", raft()).await;

        for uri in ["/api/courses", "/api/courses/paxos/open"] {
            let (status, body) = send(&app, "POST", uri, raft()).await;
            assert_eq!(status, StatusCode::CONFLICT, "{uri}: {body}");
        }
        assert_eq!(Store::at(dir.path()).slugs().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_command_of_the_agent_before_a_course_says_what_to_wait_for() {
        let dir = tempfile::tempdir().unwrap();
        let app = home(&dir);

        for (method, uri) in [("GET", "/api/export"), ("PATCH", "/api/course")] {
            let (status, body) = send(&app, method, uri, json!({})).await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"]["code"], "noCourse");
        }
    }

    #[tokio::test]
    async fn a_bad_start_creates_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let app = home(&dir);
        let mut long = raft();
        long["subject"] = json!("a".repeat(SUBJECT + 1));
        let mut empty = raft();
        empty["subject"] = json!(" \n ");
        let mut level = raft();
        level["level"] = json!("expert");

        for body in [long, empty, level] {
            let (status, answer) = send(&app, "POST", "/api/courses", body).await;
            assert!(status.is_client_error(), "{answer}");
            assert!(answer["error"]["message"].is_string(), "{answer}");
        }
        assert!(!dir.path().join(".learn").exists());
    }

    #[tokio::test]
    async fn the_home_page_asks_for_the_token() {
        let dir = tempfile::tempdir().unwrap();
        for uri in ["/", "/api/session", "/api/export"] {
            let request = Request::builder().uri(uri).body(Body::empty()).unwrap();
            let response = home(&dir).oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{uri}");
        }
    }
}
