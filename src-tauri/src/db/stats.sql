CREATE TABLE IF NOT EXISTS focus_millis(day TEXT PRIMARY KEY, ms INTEGER NOT NULL);
INSERT OR IGNORE INTO focus_millis SELECT day,seconds*1000 FROM focus_days;
CREATE TABLE IF NOT EXISTS study_epoch(id INTEGER PRIMARY KEY, since INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS study_sessions(id TEXT PRIMARY KEY, kind TEXT NOT NULL, start INTEGER NOT NULL, finish INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0, label TEXT);
CREATE INDEX IF NOT EXISTS study_session_time ON study_sessions(start);
CREATE TABLE IF NOT EXISTS study_attempts(
 id TEXT PRIMARY KEY, source TEXT UNIQUE, question TEXT NOT NULL, deck TEXT REFERENCES decks(id) ON DELETE CASCADE,
 kp TEXT, kind TEXT NOT NULL, surface TEXT NOT NULL, at INTEGER NOT NULL, correct INTEGER,
 rating INTEGER, mastered INTEGER DEFAULT 0, improved INTEGER DEFAULT 0, fresh INTEGER DEFAULT 0,
 estimated INTEGER, exam TEXT REFERENCES study_sessions(id) ON DELETE CASCADE, card TEXT REFERENCES cards(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS study_answer_time ON study_attempts(at);
CREATE INDEX IF NOT EXISTS study_answer_deck ON study_attempts(deck,at);
CREATE INDEX IF NOT EXISTS study_answer_card ON study_attempts(card);
CREATE INDEX IF NOT EXISTS study_exam ON study_attempts(exam);
CREATE TABLE IF NOT EXISTS study_intervals(id TEXT PRIMARY KEY, start INTEGER NOT NULL, finish INTEGER NOT NULL,
 kind TEXT NOT NULL, surface TEXT NOT NULL, deck TEXT REFERENCES decks(id) ON DELETE CASCADE,
 attempt TEXT REFERENCES study_attempts(id) ON DELETE CASCADE, session TEXT REFERENCES study_sessions(id) ON DELETE CASCADE,
 CHECK(finish>=start));
CREATE INDEX IF NOT EXISTS study_end ON study_intervals(finish);
CREATE INDEX IF NOT EXISTS study_start ON study_intervals(start);
CREATE INDEX IF NOT EXISTS study_session ON study_intervals(session,start);
CREATE INDEX IF NOT EXISTS study_attempt ON study_intervals(attempt);
CREATE INDEX IF NOT EXISTS study_deck ON study_intervals(deck);
CREATE TABLE IF NOT EXISTS study_awards(kind TEXT,source TEXT,reason TEXT,at INTEGER NOT NULL,PRIMARY KEY(kind,source,reason));
CREATE INDEX IF NOT EXISTS award_time ON study_awards(at);
CREATE TRIGGER IF NOT EXISTS stamp_award AFTER INSERT ON reward_ledger BEGIN
 INSERT OR IGNORE INTO study_awards VALUES(NEW.kind,NEW.source,NEW.reason,CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
CREATE TRIGGER IF NOT EXISTS clear_award AFTER DELETE ON reward_ledger BEGIN
 DELETE FROM study_awards WHERE kind=OLD.kind AND source=OLD.source AND reason=OLD.reason;
END;
CREATE TABLE IF NOT EXISTS study_adjustments(log TEXT PRIMARY KEY,exam TEXT,card TEXT, UNIQUE(exam,card));
CREATE TRIGGER IF NOT EXISTS delete_attempt AFTER DELETE ON review_logs BEGIN
 DELETE FROM study_attempts WHERE source=OLD.id;
 DELETE FROM study_adjustments WHERE log=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS delete_dynamic_attempt AFTER DELETE ON dynamic_attempt_logs BEGIN
 DELETE FROM study_attempts WHERE source=OLD.id;
END;
DROP TRIGGER IF EXISTS log_goal_review;
CREATE TRIGGER log_goal_review AFTER INSERT ON review_logs WHEN NOT EXISTS(SELECT 1 FROM study_adjustments WHERE log=NEW.id) BEGIN
 INSERT INTO study_events SELECT 'review',NEW.id,deck_id,NEW.reviewed_at FROM cards WHERE id=NEW.card_id;
END;
CREATE VIEW IF NOT EXISTS actual_reviews AS SELECT r.* FROM review_logs r
 WHERE NOT EXISTS(SELECT 1 FROM study_adjustments WHERE log=r.id);
