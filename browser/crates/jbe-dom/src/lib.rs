//! Minimal DOM representation and arena storage for Jinn Browser Engine.
//!
//! Provides deterministic node storage, parent-child relations, and safe traversals
//! bounded by `EngineLimits`.

use jbe_core::{EngineError, EngineLimits, NodeId};

/// Type of DOM node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NodeType {
    /// Root document node.
    Document,
    /// HTML element (e.g., "div", "p", "a").
    Element {
        tag_name: String,
        attributes: Vec<(String, String)>,
    },
    /// Text content inside an element.
    Text(String),
    /// HTML comment.
    Comment(String),
}

/// A node in the DOM tree.
#[derive(Debug, Clone)]
pub struct Node {
    pub id: NodeId,
    pub node_type: NodeType,
    pub parent: Option<NodeId>,
    pub children: Vec<NodeId>,
    pub shadow_root: Option<NodeId>,
}

impl Node {
    /// Creates a new unlinked node.
    pub fn new(id: NodeId, node_type: NodeType) -> Self {
        Self {
            id,
            node_type,
            parent: None,
            children: Vec::new(),
            shadow_root: None,
        }
    }

    /// Returns the element tag name if this is an element.
    pub fn tag_name(&self) -> Option<&str> {
        match &self.node_type {
            NodeType::Element { tag_name, .. } => Some(tag_name),
            _ => None,
        }
    }

    /// Returns attributes if this is an element.
    pub fn attributes(&self) -> Option<&[(String, String)]> {
        match &self.node_type {
            NodeType::Element { attributes, .. } => Some(attributes.as_slice()),
            _ => None,
        }
    }

    /// Looks up an attribute value by name (case-insensitive).
    pub fn get_attribute(&self, name: &str) -> Option<&str> {
        match &self.node_type {
            NodeType::Element { attributes, .. } => {
                for (k, v) in attributes {
                    if k.eq_ignore_ascii_case(name) {
                        return Some(v.as_str());
                    }
                }
                None
            }
            _ => None,
        }
    }

    /// Returns the `id` attribute if present.
    pub fn id_attr(&self) -> Option<&str> {
        self.get_attribute("id")
    }

    /// Returns the `class` attribute if present.
    pub fn class_attr(&self) -> Option<&str> {
        self.get_attribute("class")
    }

    /// Returns a list of classes split by whitespace.
    pub fn classes(&self) -> Vec<&str> {
        self.class_attr()
            .map(|c| c.split_whitespace().collect())
            .unwrap_or_default()
    }

    /// Checks if the element contains a given class.
    pub fn has_class(&self, class_name: &str) -> bool {
        self.classes().into_iter().any(|c| c == class_name)
    }

    /// Returns text slice if this is a Text node.
    pub fn as_text(&self) -> Option<&str> {
        match &self.node_type {
            NodeType::Text(s) => Some(s.as_str()),
            _ => None,
        }
    }
}

/// Custom element definition for Web Components.
#[derive(Debug, Clone)]
pub struct CustomElementDefinition {
    pub tag_name: String,
    pub template_html: Option<String>,
}

/// Mutation record for MutationObserver.
#[derive(Debug, Clone)]
pub struct MutationRecord {
    pub target: NodeId,
    pub added_nodes: Vec<NodeId>,
    pub removed_nodes: Vec<NodeId>,
    pub attribute_name: Option<String>,
}

/// Arena-based DOM Tree.
#[derive(Clone)]
pub struct DomTree {
    nodes: Vec<Node>,
    root: NodeId,
    limits: EngineLimits,
    custom_elements: std::collections::HashMap<String, CustomElementDefinition>,
    mutations: Vec<MutationRecord>,
}

impl std::fmt::Debug for DomTree {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DomTree")
            .field("nodes_count", &self.nodes.len())
            .field("root", &self.root)
            .field("custom_elements", &self.custom_elements.keys().collect::<Vec<_>>())
            .finish()
    }
}

impl DomTree {
    /// Creates a new DOM tree with a root Document node.
    pub fn new(limits: EngineLimits) -> Self {
        let root_id = NodeId::new(0);
        let root_node = Node::new(root_id, NodeType::Document);
        Self {
            nodes: vec![root_node],
            root: root_id,
            limits,
            custom_elements: std::collections::HashMap::new(),
            mutations: Vec::new(),
        }
    }

    /// Defines a custom element (Web Components customElements.define).
    pub fn define_custom_element(&mut self, tag_name: &str, template_html: Option<String>) {
        let lower = tag_name.to_ascii_lowercase();
        self.custom_elements.insert(
            lower.clone(),
            CustomElementDefinition {
                tag_name: lower,
                template_html,
            },
        );
    }

    /// Retrieves a custom element definition if registered.
    pub fn get_custom_element(&self, tag_name: &str) -> Option<&CustomElementDefinition> {
        self.custom_elements.get(&tag_name.to_ascii_lowercase())
    }

    /// Attaches a Shadow Root to a host element.
    pub fn attach_shadow(&mut self, host_id: NodeId, shadow_root_id: NodeId) -> Result<(), EngineError> {
        if host_id.index() >= self.nodes.len() || shadow_root_id.index() >= self.nodes.len() {
            return Err(EngineError::InvalidNodeId(host_id.index()));
        }
        self.nodes[host_id.index()].shadow_root = Some(shadow_root_id);
        self.nodes[shadow_root_id.index()].parent = Some(host_id);
        Ok(())
    }

    /// Records a DOM mutation for MutationObserver.
    pub fn record_mutation(&mut self, record: MutationRecord) {
        self.mutations.push(record);
    }

    /// Takes and clears recorded mutations (MutationObserver delivery).
    pub fn take_mutations(&mut self) -> Vec<MutationRecord> {
        std::mem::take(&mut self.mutations)
    }

    /// Returns the root Document node ID.
    pub fn root(&self) -> NodeId {
        self.root
    }

    /// Total number of nodes in the arena.
    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Borrows a node by its ID.
    pub fn get(&self, id: NodeId) -> Option<&Node> {
        self.nodes.get(id.index())
    }

    /// Mutably borrows a node by its ID.
    pub fn get_mut(&mut self, id: NodeId) -> Option<&mut Node> {
        self.nodes.get_mut(id.index())
    }

    /// Allocates an element node in the arena.
    pub fn create_element(
        &mut self,
        tag: &str,
        attributes: Vec<(String, String)>,
    ) -> Result<NodeId, EngineError> {
        self.check_node_limit()?;
        let id = NodeId::new(self.nodes.len());
        let node = Node::new(
            id,
            NodeType::Element {
                tag_name: tag.to_ascii_lowercase(),
                attributes,
            },
        );
        self.nodes.push(node);
        Ok(id)
    }

    /// Allocates a text node in the arena.
    pub fn create_text(&mut self, text: &str) -> Result<NodeId, EngineError> {
        self.check_node_limit()?;
        let id = NodeId::new(self.nodes.len());
        let node = Node::new(id, NodeType::Text(text.to_string()));
        self.nodes.push(node);
        Ok(id)
    }

    /// Allocates a comment node in the arena.
    pub fn create_comment(&mut self, comment: &str) -> Result<NodeId, EngineError> {
        self.check_node_limit()?;
        let id = NodeId::new(self.nodes.len());
        let node = Node::new(id, NodeType::Comment(comment.to_string()));
        self.nodes.push(node);
        Ok(id)
    }

    /// Appends `child` to `parent`'s children list, setting child's parent pointer.
    pub fn append_child(&mut self, parent: NodeId, child: NodeId) -> Result<(), EngineError> {
        if parent.index() >= self.nodes.len() || child.index() >= self.nodes.len() {
            return Err(EngineError::InvalidNodeId(parent.index()));
        }

        // Prevent self-parenting
        if parent == child {
            return Err(EngineError::Internal("Cannot append node to itself".into()));
        }

        // Check depth limit before linking
        let parent_depth = self.depth_of(parent);
        if parent_depth + 1 > self.limits.max_dom_depth {
            return Err(EngineError::DomLimitExceeded(format!(
                "DOM tree depth exceeded limit {}",
                self.limits.max_dom_depth
            )));
        }

        // Update child's parent
        self.nodes[child.index()].parent = Some(parent);

        // Update parent's children
        if !self.nodes[parent.index()].children.contains(&child) {
            self.nodes[parent.index()].children.push(child);
        }

        Ok(())
    }

    /// Calculates depth from root (root is depth 0).
    pub fn depth_of(&self, mut node_id: NodeId) -> usize {
        let mut depth = 0;
        let mut visited = 0;
        while let Some(node) = self.get(node_id) {
            if let Some(parent) = node.parent {
                depth += 1;
                node_id = parent;
                visited += 1;
                if visited > self.nodes.len() {
                    // Cycle guard
                    break;
                }
            } else {
                break;
            }
        }
        depth
    }

    /// Recursively collects all text under the given node.
    pub fn text_content(&self, id: NodeId) -> String {
        let mut out = String::new();
        self.collect_text(id, &mut out);
        out
    }

    fn collect_text(&self, id: NodeId, out: &mut String) {
        if let Some(node) = self.get(id) {
            match &node.node_type {
                NodeType::Text(t) => {
                    out.push_str(t);
                }
                NodeType::Element { .. } | NodeType::Document => {
                    for &child in &node.children {
                        self.collect_text(child, out);
                    }
                }
                NodeType::Comment(_) => {}
            }
        }
    }

    /// Finds the first element with the given tag name (pre-order traversal).
    pub fn find_first_by_tag(&self, tag: &str) -> Option<NodeId> {
        let tag_lower = tag.to_ascii_lowercase();
        for node in &self.nodes {
            if let Some(name) = node.tag_name() {
                if name == tag_lower {
                    return Some(node.id);
                }
            }
        }
        None
    }

    /// Finds all elements matching the given tag name.
    pub fn find_all_by_tag(&self, tag: &str) -> Vec<NodeId> {
        let tag_lower = tag.to_ascii_lowercase();
        let mut result = Vec::new();
        for node in &self.nodes {
            if let Some(name) = node.tag_name() {
                if name == tag_lower {
                    result.push(node.id);
                }
            }
        }
        result
    }

    /// Helper to enforce max DOM nodes limit.
    fn check_node_limit(&self) -> Result<(), EngineError> {
        if self.nodes.len() >= self.limits.max_dom_nodes {
            Err(EngineError::DomLimitExceeded(format!(
                "DOM node count reached maximum limit of {}",
                self.limits.max_dom_nodes
            )))
        } else {
            Ok(())
        }
    }

    /// Finds an element with the given `id` attribute.
    pub fn find_by_id(&self, id_str: &str) -> Option<NodeId> {
        for node in &self.nodes {
            if let Some(id_val) = node.id_attr() {
                if id_val == id_str {
                    return Some(node.id);
                }
            }
        }
        None
    }

    /// Sets or replaces the text content of a node.
    /// If the node has existing text children, updates the first and clears others.
    /// If no children, creates and appends a text child.
    pub fn set_text_content(&mut self, node_id: NodeId, new_text: &str) -> Result<(), EngineError> {
        if node_id.index() >= self.nodes.len() {
            return Err(EngineError::InvalidNodeId(node_id.index()));
        }

        // If the node itself is a Text node, update directly
        if let NodeType::Text(ref mut s) = self.nodes[node_id.index()].node_type {
            s.clear();
            s.push_str(new_text);
            return Ok(());
        }

        // For elements: look for existing text child
        let children = self.nodes[node_id.index()].children.clone();
        for &child in &children {
            if let Some(child_node) = self.get_mut(child) {
                if let NodeType::Text(ref mut s) = child_node.node_type {
                    s.clear();
                    s.push_str(new_text);
                    return Ok(());
                }
            }
        }

        // Otherwise create a new text node and append
        let text_id = self.create_text(new_text)?;
        self.append_child(node_id, text_id)?;
        Ok(())
    }

    /// Sets or adds an attribute to an element node.
    pub fn set_attribute(&mut self, node_id: NodeId, name: &str, value: &str) -> Result<(), EngineError> {
        if let Some(node) = self.get_mut(node_id) {
            if let NodeType::Element { ref mut attributes, .. } = node.node_type {
                for (k, v) in attributes.iter_mut() {
                    if k.eq_ignore_ascii_case(name) {
                        v.clear();
                        v.push_str(value);
                        return Ok(());
                    }
                }
                attributes.push((name.to_string(), value.to_string()));
                return Ok(());
            }
        }
        Err(EngineError::InvalidNodeId(node_id.index()))
    }

    /// Query single element matching CSS selector (#id, .class, or tag) from root.
    pub fn query_selector(&self, selector: &str) -> Option<NodeId> {
        self.query_selector_from(self.root, selector)
    }

    /// Query all elements matching CSS selector (#id, .class, or tag) from root.
    pub fn query_selector_all(&self, selector: &str) -> Vec<NodeId> {
        self.query_selector_all_from(self.root, selector)
    }

    /// Query single element matching CSS selector from specified subtree root.
    pub fn query_selector_from(&self, start: NodeId, selector: &str) -> Option<NodeId> {
        let sel = selector.trim();
        if sel.is_empty() {
            return None;
        }

        let mut queue = Vec::new();
        queue.push(start);

        while let Some(current) = queue.pop() {
            if let Some(node) = self.get(current) {
                if current != self.root && Self::matches_selector(node, sel) {
                    return Some(current);
                }
                for &child in node.children.iter().rev() {
                    queue.push(child);
                }
            }
        }
        None
    }

    /// Query all elements matching CSS selector from specified subtree root.
    pub fn query_selector_all_from(&self, start: NodeId, selector: &str) -> Vec<NodeId> {
        let sel = selector.trim();
        if sel.is_empty() {
            return Vec::new();
        }

        let mut results = Vec::new();
        let mut queue = Vec::new();
        queue.push(start);

        while let Some(current) = queue.pop() {
            if let Some(node) = self.get(current) {
                if current != self.root && Self::matches_selector(node, sel) {
                    results.push(current);
                }
                for &child in node.children.iter().rev() {
                    queue.push(child);
                }
            }
        }
        results
    }

    fn matches_selector(node: &Node, selector: &str) -> bool {
        if let NodeType::Element { tag_name, .. } = &node.node_type {
            if selector.starts_with('#') {
                let id_target = &selector[1..];
                return node.id_attr() == Some(id_target);
            } else if selector.starts_with('.') {
                let class_target = &selector[1..];
                return node.has_class(class_target);
            } else {
                return tag_name.eq_ignore_ascii_case(selector);
            }
        }
        false
    }

    /// Preorder traversal returning all NodeIds starting from root.
    pub fn preorder(&self) -> Vec<NodeId> {
        let mut res = Vec::new();
        self.preorder_helper(self.root, &mut res);
        res
    }

    fn preorder_helper(&self, current: NodeId, res: &mut Vec<NodeId>) {
        res.push(current);
        if let Some(node) = self.get(current) {
            for &child in &node.children {
                self.preorder_helper(child, res);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dom_creation_and_attributes() {
        let mut dom = DomTree::new(EngineLimits::default());
        let div = dom
            .create_element(
                "div",
                vec![
                    ("id".into(), "main".into()),
                    ("class".into(), "container active".into()),
                ],
            )
            .unwrap();

        dom.append_child(dom.root(), div).unwrap();

        let div_node = dom.get(div).unwrap();
        assert_eq!(div_node.tag_name(), Some("div"));
        assert_eq!(div_node.id_attr(), Some("main"));
        assert_eq!(div_node.class_attr(), Some("container active"));
        assert!(div_node.has_class("container"));
        assert!(div_node.has_class("active"));
        assert!(!div_node.has_class("other"));
    }

    #[test]
    fn test_text_and_hierarchy() {
        let mut dom = DomTree::new(EngineLimits::default());
        let p = dom.create_element("p", vec![]).unwrap();
        let txt1 = dom.create_text("Hello ").unwrap();
        let strong = dom.create_element("strong", vec![]).unwrap();
        let txt2 = dom.create_text("World").unwrap();

        dom.append_child(dom.root(), p).unwrap();
        dom.append_child(p, txt1).unwrap();
        dom.append_child(p, strong).unwrap();
        dom.append_child(strong, txt2).unwrap();

        assert_eq!(dom.text_content(p), "Hello World");
        assert_eq!(dom.depth_of(dom.root()), 0);
        assert_eq!(dom.depth_of(p), 1);
        assert_eq!(dom.depth_of(strong), 2);
        assert_eq!(dom.depth_of(txt2), 3);
    }

    #[test]
    fn test_node_limit_enforced() {
        let limits = EngineLimits {
            max_dom_nodes: 5,
            ..Default::default()
        };
        let mut dom = DomTree::new(limits); // Already 1 node (root)
        for _ in 1..5 {
            dom.create_element("span", vec![]).unwrap();
        }
        assert_eq!(dom.node_count(), 5);
        let err = dom.create_element("span", vec![]);
        assert!(matches!(err, Err(EngineError::DomLimitExceeded(_))));
    }

    #[test]
    fn test_depth_limit_enforced() {
        let limits = EngineLimits {
            max_dom_depth: 3,
            ..Default::default()
        };
        let mut dom = DomTree::new(limits);
        let n1 = dom.create_element("div", vec![]).unwrap();
        let n2 = dom.create_element("div", vec![]).unwrap();
        let n3 = dom.create_element("div", vec![]).unwrap();
        let n4 = dom.create_element("div", vec![]).unwrap();

        dom.append_child(dom.root(), n1).unwrap(); // depth 1
        dom.append_child(n1, n2).unwrap(); // depth 2
        dom.append_child(n2, n3).unwrap(); // depth 3
        let res = dom.append_child(n3, n4); // depth 4 -> error!
        assert!(matches!(res, Err(EngineError::DomLimitExceeded(_))));
    }

    #[test]
    fn test_query_selector_and_query_selector_all() {
        let mut dom = DomTree::new(EngineLimits::default());
        let header = dom.create_element("header", vec![("id".into(), "main-header".into())]).unwrap();
        let video = dom.create_element("video", vec![("class".into(), "player active".into())]).unwrap();
        let audio = dom.create_element("audio", vec![("class".into(), "player".into())]).unwrap();

        dom.append_child(dom.root(), header).unwrap();
        dom.append_child(dom.root(), video).unwrap();
        dom.append_child(dom.root(), audio).unwrap();

        assert_eq!(dom.query_selector("#main-header"), Some(header));
        assert_eq!(dom.query_selector("video"), Some(video));
        assert_eq!(dom.query_selector("audio"), Some(audio));
        assert_eq!(dom.query_selector(".active"), Some(video));

        let players = dom.query_selector_all(".player");
        assert_eq!(players.len(), 2);
        assert_eq!(players[0], video);
        assert_eq!(players[1], audio);
    }

    #[test]
    fn test_web_components_and_shadow_dom() {
        let mut dom = DomTree::new(EngineLimits::default());
        dom.define_custom_element("youtube-player", Some("<div class=\"yt-shadow\"></div>".into()));

        let def = dom.get_custom_element("YOUTUBE-PLAYER").unwrap();
        assert_eq!(def.tag_name, "youtube-player");
        assert!(def.template_html.is_some());

        let host = dom.create_element("youtube-player", vec![]).unwrap();
        let shadow_root = dom.create_element("#shadow-root", vec![]).unwrap();
        dom.attach_shadow(host, shadow_root).unwrap();

        let host_node = dom.get(host).unwrap();
        assert_eq!(host_node.shadow_root, Some(shadow_root));
        let shadow_node = dom.get(shadow_root).unwrap();
        assert_eq!(shadow_node.parent, Some(host));
    }

    #[test]
    fn test_mutation_observer_records() {
        let mut dom = DomTree::new(EngineLimits::default());
        let div = dom.create_element("div", vec![]).unwrap();
        dom.record_mutation(MutationRecord {
            target: div,
            added_nodes: vec![],
            removed_nodes: vec![],
            attribute_name: Some("class".into()),
        });

        let mutations = dom.take_mutations();
        assert_eq!(mutations.len(), 1);
        assert_eq!(mutations[0].attribute_name.as_deref(), Some("class"));
        assert!(dom.take_mutations().is_empty());
    }
}
