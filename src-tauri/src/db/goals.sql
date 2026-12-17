-- Only review cards participate in the static-card learning goals.
CREATE VIEW IF NOT EXISTS goal_cards AS
SELECT c.id, c.deck_id, c.due_at, c.buried_until, c.fsrs_state, c.stability, c.last_review,
       (c.fsrs_state = 2 AND c.stability >= 7.0) AS mastered,
       (c.flagged_for_review = 1 OR c.fsrs_state = 3) AS weak
FROM cards c JOIN decks d ON d.id = c.deck_id
WHERE COALESCE(d.deck_kind, 'review') = 'review'
  AND c.suspended = 0 AND c.curriculum_locked = 0 AND c.curriculum_retired = 0;

CREATE TABLE IF NOT EXISTS daily_snapshots (
    day TEXT NOT NULL, scope TEXT NOT NULL, version INTEGER NOT NULL,
    total INTEGER NOT NULL, seen INTEGER NOT NULL, mastered INTEGER NOT NULL,
    weak INTEGER NOT NULL, due INTEGER NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY(scope, version, day)
);
CREATE TABLE IF NOT EXISTS goal_revisions (
    deck_id TEXT PRIMARY KEY, revision INTEGER NOT NULL
);
-- Track membership separately from answers. Equal-sized replacements also break a trend.
CREATE TRIGGER IF NOT EXISTS goal_card_added AFTER INSERT ON cards BEGIN
    INSERT INTO goal_revisions VALUES(NEW.deck_id,1)
      ON CONFLICT(deck_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS goal_card_removed AFTER DELETE ON cards BEGIN
    INSERT INTO goal_revisions VALUES(OLD.deck_id,1)
      ON CONFLICT(deck_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS goal_card_moved AFTER UPDATE OF
    suspended, curriculum_locked, curriculum_retired, deck_id ON cards
WHEN OLD.suspended != NEW.suspended OR OLD.curriculum_locked != NEW.curriculum_locked
    OR OLD.curriculum_retired != NEW.curriculum_retired OR OLD.deck_id != NEW.deck_id
BEGIN
    INSERT INTO goal_revisions VALUES(OLD.deck_id,1)
      ON CONFLICT(deck_id) DO UPDATE SET revision=revision+1;
    INSERT INTO goal_revisions VALUES(NEW.deck_id,1)
      ON CONFLICT(deck_id) DO UPDATE SET revision=revision+1;
END;

CREATE TABLE IF NOT EXISTS study_goals (
    id TEXT PRIMARY KEY, title TEXT NOT NULL,
    goal_type TEXT NOT NULL, deck_id TEXT REFERENCES decks(id) ON DELETE CASCADE,
    target_value INTEGER NOT NULL CHECK(target_value > 0),
    deadline_date TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS goal_weak_cards (
    goal_id TEXT NOT NULL REFERENCES study_goals(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL, PRIMARY KEY(goal_id,card_id)
);
CREATE TABLE IF NOT EXISTS goal_days (
    goal_id TEXT NOT NULL REFERENCES study_goals(id) ON DELETE CASCADE,
    day TEXT NOT NULL, start_value INTEGER NOT NULL, current_value INTEGER NOT NULL,
    target INTEGER NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY(goal_id,day)
);
CREATE TABLE IF NOT EXISTS study_events (
    kind TEXT NOT NULL, source_id TEXT NOT NULL, scope TEXT NOT NULL, occurred_at TEXT NOT NULL,
    PRIMARY KEY(kind,source_id)
);
CREATE TRIGGER IF NOT EXISTS log_goal_review AFTER INSERT ON review_logs BEGIN
    INSERT INTO study_events SELECT 'review', NEW.id, deck_id, NEW.reviewed_at
        FROM cards WHERE id=NEW.card_id;
END;
