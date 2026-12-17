CREATE TABLE IF NOT EXISTS reward_ledger(
 kind TEXT,source TEXT,reason TEXT,xp INTEGER,dust INTEGER,day TEXT DEFAULT (date('now','localtime')),
 PRIMARY KEY(kind,source,reason));
CREATE TABLE IF NOT EXISTS collection(id INTEGER PRIMARY KEY,state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shop_receipts(request TEXT PRIMARY KEY,result TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS reward_daily ON reward_ledger(kind,day);
CREATE TRIGGER IF NOT EXISTS earn_rewards AFTER INSERT ON study_events BEGIN
 INSERT OR IGNORE INTO reward_ledger(kind,source,reason,xp,dust)
 SELECT NEW.kind,NEW.source_id,NEW.scope,
 CASE NEW.kind WHEN 'review' THEN 1 WHEN 'todo' THEN 3 WHEN 'pomodoro' THEN 20 WHEN 'goal' THEN 50 ELSE 0 END,
 CASE NEW.kind WHEN 'review' THEN 2 WHEN 'todo' THEN 5 WHEN 'pomodoro' THEN 30 WHEN 'goal' THEN 50 ELSE 0 END
 WHERE NEW.kind IN ('review','todo','pomodoro','goal')
 AND (NEW.kind!='review' OR EXISTS(SELECT 1 FROM review_logs WHERE id=NEW.source_id AND elapsed_ms>=400))
 AND (NEW.kind!='todo' OR (SELECT count(*) FROM reward_ledger WHERE kind='todo' AND day=date('now','localtime'))<5);
 DELETE FROM reward_ledger WHERE NEW.kind='undo' AND source=NEW.source_id AND kind IN ('review','mastered','weak');
END;
CREATE TRIGGER IF NOT EXISTS undo_rewards AFTER DELETE ON study_events WHEN OLD.kind='goal' BEGIN
 DELETE FROM reward_ledger WHERE kind='goal' AND source=OLD.source_id;
END;
