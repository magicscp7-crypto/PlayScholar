import { DesktopPetSetting, notifyLevel } from "./DesktopPet";
import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../ipc/overlay";
import { useWidget } from "../components/PomodoroPill";
import { rewardError } from "./messages";
import { badges, catalog, rarity, stages } from "./catalog";

interface Rewards {
  xp: number;
  dust: number;
  progress: number[];
  packs: boolean[];
  draws: number[];
  collection: {
    cards: number[];
    sr: number;
    ssr: number;
    pet: number;
    owned: number;
    fragments: number;
    skin: number;
    title: number;
    unlocked: number;
  };
}
const colors = [
  "#df9942",
  "#56bac8",
  "#9883df",
  "#70b989",
  "#d67387",
  "#b18764",
];
const skins = ["", "#67e8f9", "#c4b5fd", "#fbbf24"];
const get = (op = "get", index = 0) =>
  invoke<Rewards>("rewards", {
    op,
    index,
    request: op === "get" ? "" : crypto.randomUUID(),
  });
export function Companion({
  id,
  stage,
  size = 56,
}: {
  id: number;
  stage: number;
  size?: number;
}) {
  const ears = [
    "M14 24L11 6L29 17M35 17L53 6L50 24",
    "M19 20Q4 -9 27 13M37 13Q60 -9 45 20",
    "M13 26Q-6 0 28 17M36 17Q70 0 51 26",
    "M12 23L20 6L32 19L44 6L52 23",
    "M15 26L4 17L25 16M38 16L60 17L49 26",
    "M19 21Q5 2 24 7L30 22M36 22L39 7Q60 2 47 21",
  ];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill={colors[id]}
      className="inline-block"
    >
      {stage > 1 && (
        <circle
          cx="32"
          cy="33"
          r="29"
          fill="none"
          stroke={colors[id]}
          strokeDasharray="3 4"
        />
      )}
      <path d={ears[id]} />
      <rect x="10" y="15" width="44" height="40" rx={id % 2 ? 15 : 22} />
      <ellipse cx="32" cy="36" rx="17" ry="12" fill="#fff7ed" />
      {[24, 40].map((x) => (
        <circle key={x} cx={x} cy="34" r="3" fill="#22283a" />
      ))}
      <path
        d="M29 40Q32 44 35 40"
        stroke="#22283a"
        fill="none"
        strokeWidth="2"
      />
      {stage > 2 && <path d="M15 48Q32 56 49 48L46 57H18Z" fill="#f87171" />}
      {stage > 3 && (
        <path d="M20 4L26 10L32 1L38 10L44 4L41 16H23Z" fill="#fcd34d" />
      )}
    </svg>
  );
}
function Crest({ id }: { id: number }) {
  const color = colors[id % 6];
  return (
    <svg
      viewBox="0 0 100 85"
      className="mx-auto w-24"
      fill="none"
      stroke={color}
    >
      <path d="M50 3L85 23V62L50 82L15 62V23Z" fill={color} fillOpacity=".1" />
      {Array.from({ length: 3 + (id % 6) }, (_, i) => (
        <ellipse
          key={i}
          cx="50"
          cy="42"
          rx={12 + Math.floor(id / 6) * 3}
          ry="32"
          transform={"rotate(" + (i * 180) / (3 + (id % 6)) + " 50 42)"}
        />
      ))}
      <circle cx="50" cy="42" r="14" fill="var(--ps-card)" />
      <text
        x="50"
        y="48"
        fill={color}
        stroke="none"
        textAnchor="middle"
        fontSize="19"
      >
        {["∑", "λ", "⚗", "01"][Math.floor(id / 6)]}
      </text>
    </svg>
  );
}
export function RewardsDrawer({
  hud = false,
  overview = false,
}: {
  hud?: boolean;
  overview?: boolean;
}) {
  const en = useTranslation().i18n.language.startsWith("en");
  const [show] = useWidget("ps.pet");
  const [data, set] = useState<Rewards>();
  const [tab, select] = useState(0);
  const [busy, lock] = useState(false);
  const [pack, choose] = useState(0);
  const [toast, say] = useState("");
  const [draws, result] = useState<number[]>([]);
  const ref = useRef<HTMLDialogElement>(null);
  const prev = useRef<Rewards | undefined>(undefined);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false,
      timer = 0;
    const reload = async () => {
      const r = await get();
      if (disposed) return;
      const before = prev.current;
      if (before) {
        if (!hud) notifyLevel(before.xp, r.xp, en);
        const b = badges.findIndex(
          (x, i) => before.progress[i] < x[2] && r.progress[i] >= x[2],
        );
        if (b >= 0 || (hud && r.xp > before.xp)) {
          say(b >= 0 ? badges[b][en ? 1 : 0] : "+" + (r.xp - before.xp));
          clearTimeout(timer);
          timer = window.setTimeout(() => say(""), 2400);
        }
      }
      prev.current = r;
      set(r);
    };
    const subs = ["data-changed", "gamification-event", "tasks"].map((k) =>
      listen("playscholar://" + k, reload),
    );
    void reload();
    return () => {
      disposed = true;
      clearTimeout(timer);
      subs.forEach((s) => void s.then((fn) => fn()));
    };
  }, [en, hud]);
  useEffect(() => {
    if (!hud || !data) return;
    const color = skins[data.collection.skin];
    if (color)
      document.documentElement.style.setProperty("--ps-hud-accent", color);
    else document.documentElement.style.removeProperty("--ps-hud-accent");
  }, [hud, data?.collection.skin]);
  if (!data) return null;
  const c = data.collection,
    stage = stages(data.xp);
  const titles = en
    ? ["", "Reader", "Navigator", "Polymath"]
    : ["", "读书人", "领航员", "博学者"];
  if (hud)
    return show ? (
      <span
        title={titles[c.title]}
        className={toast ? "animate-pulse drop-shadow-md" : ""}
      >
        <Companion id={c.pet} stage={stage} size={22} />
      </span>
    ) : null;
  const act = async (op: string, n: number) => {
    if (busy) return;
    lock(true);
    try {
      const next = await get(op, n);
      set(next);
      result(next.draws);
    } catch (e) {
      say(rewardError(e, en));
      setTimeout(() => say(""), 3000);
    } finally {
      lock(false);
    }
  };
  const tabs = en
    ? ["Companions", "Scholars", "Badges"]
    : ["伙伴与装扮", "学者图鉴", "成就勋章"];
  const button =
    "rounded-md border border-current/20 px-2 py-1.5 hover:bg-current/10 disabled:opacity-50";
  const notice = toast ? (
    <div
      role="status"
      className="fixed top-16 right-5 z-[500] rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-ink)] px-4 py-3 text-sm"
    >
      {toast}
    </div>
  ) : null;
  return (
    <>
      <button
        aria-label={en ? "Collection" : "收藏与成就"}
        onClick={() => ref.current?.showModal()}
        title={en ? "Companion & collection" : "伴学伙伴与收藏"}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs whitespace-nowrap tabular-nums hover:bg-current/5"
      >
        <Companion stage={stage} id={c.pet} size={overview ? 30 : 23} />
        {overview && (en ? "Companion" : "伴学伙伴")} Lv.
        {1 + Math.floor(data.xp / 100)} · ✦ {data.dust}
      </button>
      {!ref.current?.open && notice}
      <dialog
        ref={ref}
        className="m-0 ml-auto h-dvh max-h-dvh w-[min(96vw,530px)] overflow-auto bg-[var(--ps-card)] p-5 text-xs text-[var(--ps-text)] backdrop:bg-black/50"
      >
        {notice}
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">
            {en ? "Collection" : "学者收藏室"}　{titles[c.title]}
          </h2>
          <button className={button} onClick={() => ref.current?.close()}>
            ×
          </button>
        </div>
        <p>
          {data.xp} XP　✦ {data.dust} {en ? "Stardust" : "星尘"}　◇{" "}
          {c.fragments} {en ? "Fragments" : "碎片"}
        </p>
        <nav className="my-5 flex gap-4">
          {tabs.map((name, i) => (
            <button
              key={i}
              className={
                tab === i
                  ? "border-b-2 border-[var(--ps-accent)] pb-1 font-bold"
                  : "pb-1"
              }
              onClick={() => select(i)}
            >
              {name}
            </button>
          ))}
        </nav>
        {tab === 0 ? (
          <>
            <div className="mb-4">
              {en ? "Stage" : "成长阶段"} {stage}/4 · 100 / 500 / 2000 XP
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(en
                ? ["Ember", "Brook", "Iris", "Fern", "Rose", "Cocoa"]
                : ["焰尾", "溪耳", "鸢羽", "森角", "蔷薇", "可可"]
              ).map((name, i) => (
                <button
                  disabled={busy}
                  className={button}
                  key={i}
                  onClick={() => act("pet", i)}
                >
                  <Companion id={i} stage={stage} />
                  <p>
                    {name}{" "}
                    {c.pet === i
                      ? "✓"
                      : i && !(c.owned & (1 << i))
                        ? "◇10"
                        : ""}
                  </p>
                </button>
              ))}
            </div>
            <DesktopPetSetting />
            {["skin", "title"].map((k, j) => (
              <div key={k} className="my-4 flex items-center gap-2">
                {j ? (en ? "Title" : "称号") : en ? "HUD" : "皮肤"}
                {(j ? titles : skins).map((s, i) => (
                  <button
                    disabled={busy}
                    className={button}
                    key={i}
                    onClick={() => act(k, i)}
                  >
                    {j ? s || "—" : <span style={{ color: s }}>◆</span>}{" "}
                    {(j ? c.title : c.skin) === i
                      ? "✓"
                      : i && !(c.unlocked & (1 << (i + j * 4)))
                        ? "◇5"
                        : ""}
                  </button>
                ))}
              </div>
            ))}
            <button
              className={button}
              disabled={busy}
              onClick={() => act("shield", 0)}
            >
              {en ? "Streak shield" : "连胜护盾"} ◇15
            </button>
          </>
        ) : tab === 1 ? (
          <>
            <div className="flex gap-2">
              <select
                className={button}
                value={pack}
                onChange={(e) => choose(+e.target.value)}
              >
                {(en
                  ? ["All", "Math", "Physics", "Life", "Computing"]
                  : ["综合", "数学", "物理", "化学生命", "计算机"]
                ).map((k, i) => (
                  <option
                    value={i}
                    disabled={i > 0 && !data.packs[i - 1]}
                    key={i}
                  >
                    {k}
                  </option>
                ))}
              </select>
              <button
                className={button}
                disabled={busy || data.dust < 100}
                onClick={() => act("one", pack)}
              >
                {en ? "Draw" : "单抽"} ✦100
              </button>
              <button
                className={button}
                disabled={busy || data.dust < 900}
                onClick={() => act("ten", pack)}
              >
                {en ? "Draw 10" : "十连"} ✦900
              </button>
            </div>
            <p className="my-3">
              N 60% · R 28% · SR 10% · SSR 2%　{en ? "Pity" : "保底"} SR+{" "}
              {10 - c.sr} / SSR {50 - c.ssr}
            </p>
            <p>
              {en
                ? "Review subject decks to unlock packs."
                : "复习对应学科牌组可解锁主题包。"}{" "}
              {draws.map((id) => catalog[id][en ? 1 : 0]).join(" · ")}
            </p>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {catalog.map((row, i) => (
                <div
                  key={i}
                  className="rounded-md border p-2 text-center"
                  style={{
                    borderColor: colors[i % 6] + "70",
                    background: colors[i % 6] + "0c",
                  }}
                >
                  <div className="flex justify-between">
                    <b style={{ color: colors[i % 6] }}>{rarity[i % 6]}</b>
                    <span>{c.cards[i] ? "✓" : "·"}</span>
                  </div>
                  <Crest id={i} />
                  <h4 className="font-bold">{row[en ? 1 : 0]}</h4>
                  {c.cards[i] ? (
                    <>
                      <p className="my-2">{row[en ? 3 : 2]}</p>
                      <details>
                        <summary className="cursor-pointer">
                          {row[en ? 5 : 4]}
                        </summary>
                        {row[6]}
                      </details>
                    </>
                  ) : (
                    <button
                      disabled={busy}
                      className={button + " mt-2"}
                      onClick={() => act("craft", i)}
                    >
                      {en ? "Craft" : "合成"} ◇{[5, 5, 15, 15, 40, 100][i % 6]}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {badges.map((row, i) => (
              <div key={i} className="rounded-lg border border-current/10 p-3">
                <b>
                  {data.progress[i] >= row[2] ? "🏅" : "○"} {row[en ? 1 : 0]}
                </b>
                <p className="my-1">
                  {data.progress[i]} / {row[2]}
                </p>
                <progress
                  className="w-full"
                  value={data.progress[i]}
                  max={row[2]}
                />
              </div>
            ))}
          </div>
        )}
      </dialog>
    </>
  );
}
