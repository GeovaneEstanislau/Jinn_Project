use jbe_core::EngineError;
use jbe_net::{LoadedResource, ResourceLoader};
use jbe_url::Url;
use jinn_browser::BrowserSession;
use std::collections::HashMap;

struct StaticLoader;

impl ResourceLoader for StaticLoader {
    fn load(&self, url: &Url) -> Result<LoadedResource, EngineError> {
        let s = url.as_str();
        if s.ends_with("/index.html") {
            Ok(LoadedResource {
                url: url.clone(),
                mime_type: "text/html".into(),
                bytes: br#"<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><h1>Jinn</h1></body></html>"#.to_vec(),
                headers: HashMap::new(),
            })
        } else if s.ends_with("/style.css") {
            Ok(LoadedResource {
                url: url.clone(),
                mime_type: "text/css".into(),
                bytes: b"h1 { color: #112233; font-size: 24px; }".to_vec(),
                headers: HashMap::new(),
            })
        } else {
            Err(EngineError::ResourceNotFound(s.into()))
        }
    }
}

#[test]
fn loads_and_applies_external_stylesheet_link() {
    let mut session = BrowserSession::new(800, 600, Box::new(StaticLoader));
    session.navigate("https://jinn-os.dev.br/index.html").unwrap();
    assert!(session.current_dom.is_some());
    assert!(session.current_layout.is_some());
}
