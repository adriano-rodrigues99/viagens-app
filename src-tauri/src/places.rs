//! O mínimo de src/lib/places.ts (search com limite 1 e parseRoute) pro /novo do Telegram.
use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Deserialize)]
pub struct Place {
    pub code: String,
    pub name: String,
    pub city: String,
    pub country: String,
    pub kind: String,
}

struct Entry { p: Place, code: String, city: String, name: String }

fn index() -> &'static [Entry] {
    static I: OnceLock<Vec<Entry>> = OnceLock::new();
    I.get_or_init(|| {
        let all: Vec<Place> = serde_json::from_str(include_str!("../../src/lib/places.json")).expect("places.json");
        all.into_iter().map(|p| Entry { code: norm(&p.code), city: norm(&p.city), name: norm(&p.name), p }).collect()
    })
}

/// Sem acento, minúsculo, hífen e espaços repetidos viram um espaço.
/// shortcut: tira acento por tabela (latim comum), não NFD completo; trocar por unicode-normalization se um nome falhar.
pub fn norm(s: &str) -> String {
    let folded: String = s.chars().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).map(|c| match c {
        'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' | 'Á' | 'À' | 'Â' | 'Ã' | 'Ä' | 'Å' => 'a',
        'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
        'ç' | 'Ç' => 'c',
        'ñ' | 'Ñ' => 'n',
        '-' => ' ',
        c => c,
    }).collect::<String>().to_lowercase();
    folded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn alias(n: &str) -> Option<&'static str> {
    Some(match n { "floripa" => "FLN", "sampa" => "SAO", "rio" => "RIO", "bh" => "CNF", "poa" => "POA", _ => return None })
}

/// Primeiro resultado do `search` do front: menor score, cidade antes de aeroporto, Brasil antes, nome.
pub fn best(q: &str) -> Option<&'static Place> {
    let n = norm(q);
    if n.is_empty() { return None }
    let aliased = alias(&n);
    index().iter().filter_map(|e| {
        let s = if Some(e.p.code.as_str()) == aliased || e.code == n { 0 }
            else if e.code.starts_with(&n) { 1 }
            else if e.city.starts_with(&n) { 2 }
            else if e.name.starts_with(&n) { 3 }
            else { return None };
        Some(((s, e.p.kind != "city", e.p.country != "BR", e.p.name.as_str()), &e.p))
    }).min_by(|a, b| a.0.cmp(&b.0)).map(|(_, p)| p)
}

pub fn place(code: &str) -> Option<&'static Place> {
    index().iter().find(|e| e.p.code == code).map(|e| &e.p)
}

/// "floripa rio" -> (FLN, RIO); só o destino sai da origem dos Ajustes (sem ela: None).
pub fn parse_route(q: &str, home: Option<&str>) -> Option<(&'static Place, &'static Place)> {
    let n = norm(q);
    let words: Vec<&str> = n.split(' ').filter(|w| !w.is_empty()).collect();
    let mut found = vec![];
    let mut i = 0;
    while i < words.len() {
        let (j, hit) = (i + 1..=words.len()).rev().find_map(|j| best(&words[i..j].join(" ")).map(|p| (j, p)))?;
        found.push(hit);
        i = j;
    }
    let (from, to) = match found.as_slice() {
        [to] => (place(home?)?, *to),
        [from, to] => (*from, *to),
        _ => return None,
    };
    (from.code != to.code).then_some((from, to))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codes(q: &str) -> Option<(String, String)> {
        parse_route(q, Some("FLN")).map(|(a, b)| (a.code.clone(), b.code.clone()))
    }

    #[test]
    fn como_o_front() {
        assert_eq!(best("rio").unwrap().code, "RIO");
        assert_eq!(best("florian").unwrap().code, "FLN");
        assert_eq!(best("bogotá").unwrap().code, "BOG");
        assert_eq!(best("sampa").unwrap().code, "SAO");
        assert_eq!(best("são-paulo").unwrap().code, "SAO");
        assert!(best("").is_none());
        let p = |a: &str, b: &str| Some((a.to_string(), b.to_string()));
        assert_eq!(codes("floripa rio"), p("FLN", "RIO"));
        assert_eq!(codes("FLN GIG"), p("FLN", "GIG"));
        assert_eq!(codes("bogota"), p("FLN", "BOG"));
        assert_eq!(codes("são paulo bogota"), p("SAO", "BOG"));
        assert_eq!(codes("floripa  são-paulo"), p("FLN", "SAO"));
        assert_eq!(codes("xyzzy"), None);
        assert_eq!(codes("floripa"), None);
        assert_eq!(codes(""), None);
        // só o destino: sai da origem dos Ajustes; sem ela não dá pra montar a rota
        assert_eq!(parse_route("bogota", Some("GRU")).map(|(a, b)| (a.code.as_str(), b.code.as_str())), Some(("GRU", "BOG")));
        assert!(parse_route("bogota", None).is_none());
        assert!(parse_route("floripa rio", None).is_some());
    }
}
