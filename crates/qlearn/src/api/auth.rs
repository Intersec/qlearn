//! Who may talk to the server.
//!
//! The server binds the loopback address, which stops another machine. It
//! does not stop another user on this one, or a page in another tab. A token
//! does.

use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{Method, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use super::ApiError;

/// What the guard checks: the token, and the port that names the cookie.
#[derive(Clone)]
pub struct Keys {
    pub token: Arc<String>,
    pub port: u16,
}

impl Keys {
    pub fn new(token: String, port: u16) -> Self {
        Self {
            token: Arc::new(token),
            port,
        }
    }
}

/// The cookie that the first page load leaves behind, for the server on
/// `port`.
///
/// A browser keeps one jar for 127.0.0.1 and ignores the port. With one name
/// for every server, the course of a second worktree would overwrite the
/// cookie of the first, and the first tab would get 401.
pub fn cookie_name(port: u16) -> String {
    format!("qlearn_token_{port}")
}

/// A random token, made once per run.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system has no randomness");

    hex::encode(bytes)
}

/// Let the request through when it carries the token, as a query parameter
/// or as the cookie that the first load set.
pub async fn guard(State(keys): State<Keys>, request: Request, next: Next) -> Response {
    let token = keys.token.as_bytes();
    let from_query = query_tokens(&request).any(|t| same(t.as_bytes(), token));
    let from_cookie = cookies(&request).any(|value| same(value.as_bytes(), token));

    // JSON, as every other error: the page and the commands of the agent
    // read one shape.
    if !from_query && !from_cookie {
        return ApiError::unauthorized(
            "open the address that qlearn printed: it carries the token".to_owned(),
        )
        .into_response();
    }
    if !from_this_site(&request, keys.port) {
        return ApiError::forbidden(
            "a write must come from the page of this server, not from another site".to_owned(),
        )
        .into_response();
    }

    let mut response = next.run(request).await;

    // Hand the cookie over once, so the address bar stays clean afterwards.
    if from_query && !from_cookie {
        let value = format!(
            "{}={}; Path=/; SameSite=Strict; HttpOnly",
            cookie_name(keys.port),
            keys.token
        );
        if let Ok(value) = value.parse() {
            response.headers_mut().insert(header::SET_COOKIE, value);
        }
    }
    response
}

/// Whether a write comes from the page of this server, or from no page.
///
/// The cookie does not tell: a browser sends it from every port of
/// 127.0.0.1, and a POST in `text/plain` needs no preflight. A read is
/// let through, because another site cannot read the answer, and a link
/// from another site must still open the page.
fn from_this_site(request: &Request, port: u16) -> bool {
    if matches!(*request.method(), Method::GET | Method::HEAD) {
        return true;
    }
    let headers = request.headers();
    let fetch_site = headers
        .get("sec-fetch-site")
        .and_then(|value| value.to_str().ok());
    if matches!(fetch_site, Some("same-site" | "cross-site")) {
        return false;
    }
    // The commands of the agent send no Origin.
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let ours = [
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ];
    origin
        .to_str()
        .is_ok_and(|origin| ours.iter().any(|ours| ours == origin))
}

/// Every `t` of the query. Read by hand, because an extractor answers a
/// query that it cannot read, a repeated `t` for one, with plain text.
fn query_tokens(request: &Request) -> impl Iterator<Item = String> + '_ {
    let query = request.uri().query().unwrap_or_default();

    form_urlencoded::parse(query.as_bytes())
        .filter(|(name, _)| name == "t")
        .map(|(_, value)| value.into_owned())
}

/// The value of every cookie. The browser sends the cookies of every qlearn
/// server on the loopback, so the one of this server is found by its value.
fn cookies(request: &Request) -> impl Iterator<Item = &str> {
    request
        .headers()
        .get_all(header::COOKIE)
        .into_iter()
        .filter_map(|header| header.to_str().ok())
        .flat_map(|header| header.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .map(|(_, value)| value)
}

/// Equal or not, in a time that does not tell where the two differ, so
/// another local user cannot guess the token byte by byte.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |diff, (x, y)| diff | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_32_random_bytes_in_hex() {
        let one = new_token();

        assert_eq!(one.len(), 64, "{one}");
        assert!(one.chars().all(|c| c.is_ascii_hexdigit()), "{one}");
        assert_ne!(one, new_token());
    }

    #[test]
    fn two_tokens_are_the_same_only_byte_for_byte() {
        assert!(same(b"abcd", b"abcd"));
        assert!(!same(b"abcd", b"abce"));
        assert!(!same(b"abcd", b"abc"));
        assert!(!same(b"", b"a"));
    }
}
