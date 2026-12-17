use super::documents::PageUploadInput;
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moved_page_does_not_inherit_removed_sources() {
        let db = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&db).unwrap();
        db.execute_batch("INSERT INTO documents(id,deck_id,filename,file_type,created_at) SELECT 'doc',id,'x','md','today' FROM decks LIMIT 1;
 INSERT INTO document_pages(id,document_id,page_number,raw_text) VALUES ('a','doc',1,'A'),('b','doc',2,'B');
 INSERT INTO knowledge_points(id,document_id,deck_id,page_number,title) SELECT 'ka','doc',deck_id,1,'old' FROM documents WHERE id='doc';
 INSERT INTO knowledge_points(id,document_id,deck_id,page_number,title) SELECT 'kb','doc',deck_id,2,'new' FROM documents WHERE id='doc';").unwrap();
        let pages = [PageUploadInput {
            page_number: 1,
            raw_text: "B".into(),
            image_base64: None,
            needs_vision: false,
        }];
        revise(&db, "doc", &pages).unwrap();
        let n:i64=db.query_row("SELECT count(*) FROM knowledge_point_sources WHERE document_id='doc' AND page_number=1",[],|r|r.get(0)).unwrap();
        assert_eq!(n, 1);
        let id: String = db
            .query_row(
                "SELECT kp_id FROM knowledge_point_sources WHERE page_number=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(id, "kb");
    }
}

pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS knowledge_point_sources(
 kp_id TEXT REFERENCES knowledge_points(id) ON DELETE CASCADE,
 document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
 page_number INTEGER NOT NULL,excerpt TEXT,version INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(kp_id,document_id,page_number));
 CREATE TABLE IF NOT EXISTS page_versions(doc TEXT REFERENCES documents(id) ON DELETE CASCADE,page INTEGER, fingerprint TEXT, revision INTEGER, PRIMARY KEY(doc,page));
 CREATE INDEX IF NOT EXISTS source_pages ON knowledge_point_sources(document_id,page_number);
 CREATE TRIGGER IF NOT EXISTS kp_source AFTER INSERT ON knowledge_points BEGIN
 INSERT OR REPLACE INTO knowledge_point_sources VALUES(NEW.id,NEW.document_id,NEW.page_number,NEW.source_excerpt,
 COALESCE((SELECT revision FROM page_versions WHERE doc=NEW.document_id AND page=NEW.page_number),1)); END;
 CREATE TRIGGER IF NOT EXISTS kp_excerpt AFTER UPDATE OF source_excerpt ON knowledge_points BEGIN
 INSERT OR REPLACE INTO knowledge_point_sources VALUES(NEW.id,NEW.document_id,NEW.page_number,NEW.source_excerpt,
 COALESCE((SELECT revision FROM page_versions WHERE doc=NEW.document_id AND page=NEW.page_number),1)); END;
 INSERT OR IGNORE INTO knowledge_point_sources SELECT id,document_id,page_number,source_excerpt,1 FROM knowledge_points WHERE page_number>0;")
}

pub fn merge(db: &Connection, doc: &str) -> rusqlite::Result<()> {
    // Only exact agreement on meaning and title is eligible for automatic merging.
    let mut stmt=db.prepare("SELECT id,lower(trim(title)),trim(summary),category,page_number,EXISTS(SELECT 1 FROM cards WHERE knowledge_point_id=k.id) FROM knowledge_points k WHERE document_id=?1 AND status='active' ORDER BY 6 DESC, page_number")?;
    let rows = stmt
        .query_map([doc], |r| {
            Ok((
                r.get::<_, String>(0)?,
                (
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ),
                r.get::<_, i64>(4)?,
                r.get::<_, bool>(5)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut seen = HashMap::new();
    for (id, key, page, used) in rows {
        if key.1.is_empty() {
            continue;
        }
        let (primary, first) = seen.entry(key).or_insert((id.clone(), page));
        if page == *first || used {
            continue;
        }
        db.execute("INSERT OR IGNORE INTO knowledge_point_sources SELECT ?1,document_id,page_number,excerpt,version FROM knowledge_point_sources WHERE kp_id=?2",params![*primary,id])?;
        db.execute("DELETE FROM knowledge_points WHERE id=?1", [id])?;
    }
    db.execute("UPDATE document_pages SET kp_count=(SELECT COUNT(*) FROM knowledge_point_sources s JOIN knowledge_points k ON s.kp_id=k.id WHERE s.document_id=?1 AND s.page_number=document_pages.page_number AND k.status='active') WHERE document_id=?1",[doc])?;
    Ok(())
}

pub fn detach(db: &Connection, doc: &str, page: i64) -> rusqlite::Result<()> {
    db.execute(
        "DELETE FROM knowledge_point_sources WHERE document_id=?1 AND page_number=?2",
        params![doc, page],
    )?;
    db.execute("UPDATE knowledge_points SET page_number=(SELECT MIN(page_number) FROM knowledge_point_sources WHERE kp_id=knowledge_points.id),
 source_excerpt=(SELECT excerpt FROM knowledge_point_sources WHERE kp_id=knowledge_points.id ORDER BY page_number LIMIT 1)
 WHERE document_id=?1 AND page_number=?2 AND EXISTS(SELECT 1 FROM knowledge_point_sources WHERE kp_id=knowledge_points.id)",params![doc,page])?;
    db.execute("UPDATE cards SET page_number=(SELECT page_number FROM knowledge_points k WHERE k.id=cards.knowledge_point_id)
 WHERE document_id=?1 AND page_number=?2 AND knowledge_point_id IN(SELECT id FROM knowledge_points WHERE document_id=?1)",params![doc,page])?;
    Ok(())
}

fn fingerprint(text: &str, image: Option<&[u8]>) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut h);
    image.hash(&mut h);
    format!("{:x}", h.finish())
}

pub fn revise(
    db: &Connection,
    doc: &str,
    pages: &[PageUploadInput],
) -> rusqlite::Result<HashSet<i64>> {
    use base64::Engine;
    let mut stmt = db.prepare(
        "SELECT page_number,raw_text,image_path FROM document_pages WHERE document_id=?1",
    )?;
    let old = stmt
        .query_map([doc], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut known = HashMap::<String, Vec<i64>>::new();
    for (n, text, path) in &old {
        let image = path.as_ref().and_then(|v| std::fs::read(v).ok());
        known
            .entry(fingerprint(text, image.as_deref()))
            .or_default()
            .push(*n);
    }
    let mut keep = HashSet::new();
    let mut moves = Vec::new();
    for p in pages {
        let n = p.page_number;
        let bytes = p.image_base64.as_deref().and_then(|s| {
            base64::engine::general_purpose::STANDARD
                .decode(s.split_once(',').map_or(s, |v| v.1))
                .ok()
        });
        let hash = fingerprint(&p.raw_text, bytes.as_deref());
        db.execute("INSERT INTO page_versions VALUES(?1,?2,?3,1) ON CONFLICT(doc,page) DO UPDATE SET revision=revision+(fingerprint<>excluded.fingerprint),fingerprint=excluded.fingerprint",params![doc,n,hash])?;
        if let Some(ns) = known.get_mut(&hash) {
            if !ns.is_empty() {
                let i = ns.iter().position(|v| *v == n).unwrap_or(0);
                let from = ns.remove(i);
                moves.push((from, n));
                keep.insert(n);
            }
        }
    }
    for (from, _) in &moves {
        remap(db, doc, *from, -*from)?;
    }
    for (n, _, _) in old {
        if moves.iter().any(|(from, _)| *from == n) {
            continue;
        }
        let deleted = n > pages.len() as i64 || keep.contains(&n);
        if deleted {
            detach(db, doc, n)?;
            db.execute("UPDATE knowledge_points SET status='needs_review',page_number=0 WHERE document_id=?1 AND page_number=?2",params![doc,n])?;
            db.execute(
                "UPDATE cards SET page_number=0 WHERE document_id=?1 AND page_number=?2",
                params![doc, n],
            )?;
        }
        db.execute(
            "DELETE FROM document_pages WHERE document_id=?1 AND page_number=?2",
            params![doc, n],
        )?;
    }
    for (from, n) in moves {
        remap(db, doc, -from, n)?;
    }
    Ok(keep)
}
fn remap(db: &Connection, doc: &str, from: i64, to: i64) -> rusqlite::Result<()> {
    for table in [
        "knowledge_points",
        "knowledge_point_sources",
        "cards",
        "document_pages",
    ] {
        db.execute(
            &format!("UPDATE {table} SET page_number=?3 WHERE document_id=?1 AND page_number=?2"),
            params![doc, from, to],
        )?;
    }
    Ok(())
}
