use super::DbState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize, Deserialize, Default)]
struct Collection {
    sr: u32,
    ssr: u32,
    fragments: i64,
    cards: [u32; 24],
    pet: usize,
    owned: u32,
    skin: usize,
    title: usize,
    unlocked: u32,
}
fn roll(s: &mut Collection, random: u32, subject: Option<usize>) -> usize {
    s.sr += 1;
    s.ssr += 1;
    let p = random % 100;
    let rarity = if s.ssr >= 50 || p < 2 {
        5
    } else if s.sr >= 10 || p < 12 {
        4
    } else if p < 40 {
        2 + (random / 100 % 2) as usize
    } else {
        (random / 100 % 2) as usize
    };
    if rarity == 5 {
        s.ssr = 0
    }
    if rarity >= 4 {
        s.sr = 0
    }
    let id = subject.unwrap_or((random / 200 % 4) as usize) * 6 + rarity;
    if s.cards[id] > 0 {
        s.fragments += [1, 1, 3, 3, 10, 25][rarity];
    }
    s.cards[id] += 1;
    id
}

fn transact(conn: &Connection, op: &str, index: usize, request: &str) -> Result<Value, String> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    let mut s: Collection = tx
        .query_row("SELECT state FROM collection WHERE id=1", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()
        .map_err(err)?
        .map(|v| serde_json::from_str(&v))
        .transpose()
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let (xp, mut dust): (i64, i64) = tx
        .query_row(
            "SELECT COALESCE(sum(xp),0),COALESCE(sum(dust),0) FROM reward_ledger",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    let mut draws = Vec::<usize>::new();
    let mut packs = [false; 4];
    let names=tx.prepare("SELECT DISTINCT name FROM decks JOIN reward_ledger ON reason=decks.id WHERE kind='review'").map_err(err)?.query_map([],|r|r.get::<_,String>(0)).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
    for name in names {
        for (i, keys) in [
            "数学|代数|几何|math|calc|algebra",
            "物理|天文|力学|physics|astro",
            "化学|生物|医学|生命|bio|chem|med",
            "计算机|编程|算法|computer|code|cs",
        ]
        .iter()
        .enumerate()
        {
            if keys.split('|').any(|k| name.to_lowercase().contains(k)) {
                packs[i] = true
            }
        }
    }
    let receipt = tx
        .query_row(
            "SELECT result FROM shop_receipts WHERE request=?1",
            [request],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(old) = receipt {
        draws = serde_json::from_str(&old).map_err(|e| e.to_string())?
    } else if op != "get" {
        if request.is_empty() || index > 24 {
            return Err("invalid_order".into());
        }
        let mut cost = 0;
        match op {
            "one" | "ten" => {
                let count = if op == "one" { 1 } else { 10 };
                cost = if count == 1 { 100 } else { 900 };
                if index > 0 && !packs.get(index - 1).copied().unwrap_or(false) {
                    return Err("pack_locked".into());
                }
                for _ in 0..count {
                    let n: u32 = tx
                        .query_row("SELECT abs(random()%100000000)", [], |r| r.get(0))
                        .map_err(err)?;
                    draws.push(roll(&mut s, n, index.checked_sub(1)));
                }
            }
            "craft" if index < 24 && s.cards[index] == 0 => {
                s.fragments -= [5, 5, 15, 15, 40, 100][index % 6];
                s.cards[index] = 1;
            }
            "pet" if index < 6 => {
                if index != 0 && s.owned & (1 << index) == 0 {
                    s.owned |= 1 << index;
                    s.fragments -= 10
                }
                s.pet = index;
            }
            "skin" | "title" if index < 4 => {
                let bit = 1 << (index + if op == "skin" { 0 } else { 4 });
                if index != 0 && s.unlocked & bit == 0 {
                    s.fragments -= 5;
                    s.unlocked |= bit
                }
                if op == "skin" {
                    s.skin = index
                } else {
                    s.title = index
                }
            }
            "shield" => {
                tx.execute(
                    "INSERT OR IGNORE INTO streak_state(id,freezes) VALUES(1,0)",
                    [],
                )
                .map_err(err)?;
                if tx
                    .execute(
                        "UPDATE streak_state SET freezes=freezes+1 WHERE freezes<2",
                        [],
                    )
                    .map_err(err)?
                    == 0
                {
                    return Err("shield_full".into());
                }
                s.fragments -= 15;
            }
            _ => return Err("invalid_choice".into()),
        }
        if dust < cost {
            return Err("insufficient_dust".into());
        }
        if s.fragments < 0 {
            return Err("insufficient_fragments".into());
        }
        dust -= cost;
        tx.execute(
            "INSERT INTO reward_ledger(kind,source,reason,xp,dust) VALUES('shop',?1,?2,0,?3)",
            params![request, op, -cost],
        )
        .map_err(err)?;
        tx.execute(
            "INSERT INTO shop_receipts VALUES(?1,?2)",
            params![request, json!(draws).to_string()],
        )
        .map_err(err)?;
        tx.execute(
            "INSERT OR REPLACE INTO collection VALUES(1,?1)",
            [json!(s).to_string()],
        )
        .map_err(err)?;
    }
    let count = |kind: &str| {
        tx.query_row(
            "SELECT count(*) FROM reward_ledger WHERE kind=?1",
            [kind],
            |r| r.get::<_, i64>(0),
        )
        .map_err(err)
    };
    let scalar = |sql: &str| tx.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(err);
    let reviews = count("review")?;
    let goals = count("goal")?;
    let mastery = count("mastered")?;
    let focus = count("pomodoro")?;
    let todo = count("todo")?;
    let gates = scalar("SELECT count(*) FROM study_events WHERE kind='gate'")?;
    let made = scalar("SELECT count(*) FROM cards WHERE document_id IS NOT NULL")?;
    let unique = s.cards.iter().filter(|v| **v > 0).count() as i64;
    let streak=scalar("SELECT COALESCE(max(n),0) FROM (SELECT count(*) n FROM (SELECT day,julianday(day)-row_number() OVER(ORDER BY day) AS grp FROM (SELECT DISTINCT day FROM reward_ledger WHERE kind='review')) GROUP BY grp)")?;
    let progress = [
        reviews,
        reviews,
        reviews,
        reviews,
        goals,
        goals,
        mastery,
        mastery,
        count("weak")?,
        focus,
        focus,
        todo,
        todo,
        gates,
        made,
        made,
        unique,
        unique,
        streak,
        streak,
    ];
    tx.commit().map_err(err)?;
    Ok(json!({"xp":xp,"dust":dust,"collection":s,"draws":draws,"progress":progress,"packs":packs}))
}
fn err(e: rusqlite::Error) -> String {
    e.to_string()
}
#[tauri::command]
pub fn rewards(
    app: AppHandle,
    db: State<'_, DbState>,
    op: String,
    index: usize,
    request: String,
) -> Result<Value, String> {
    let result = transact(&*db.0.lock().unwrap(), &op, index, &request)?;
    if op != "get" {
        let _ = app.emit("playscholar://gamification-event", ());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guarantees() {
        let mut s = Collection::default();
        for i in 1..=50 {
            let id = roll(&mut s, 50, None);
            assert_eq!(
                id,
                if i == 50 {
                    5
                } else if i % 10 == 0 {
                    4
                } else {
                    0
                }
            );
        }
        assert_eq!(s.sr + s.ssr, 0);
        assert_eq!(s.fragments, 74)
    }
    #[test]
    fn atomic_purchase() {
        let db = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&db).unwrap();
        assert_eq!(transact(&db, "one", 0, "a").unwrap_err(), "insufficient_dust");
        assert_eq!(transact(&db, "pet", 1, "a").unwrap_err(), "insufficient_fragments");
        assert_eq!(transact(&db, "one", 1, "a").unwrap_err(), "pack_locked");

        db.execute(
            "INSERT INTO reward_ledger VALUES('test','1','test',0,900,'day')",
            [],
        )
        .unwrap();
        let result = transact(&db, "ten", 0, "a").unwrap();
        assert_eq!(result["dust"], 0);
        assert_eq!(result, transact(&db, "ten", 0, "a").unwrap());
        assert!(transact(&db, "craft", 99, "b").is_err());
    }
}
