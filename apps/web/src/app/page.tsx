import Link from "next/link";
import { auth } from "@/auth";
import { Logo } from "@/components/Logo";

const BOARD = [
  { rank: 1, name: "Ice Cold Killers", owner: "Devin", points: 412.6 },
  { rank: 2, name: "Nadia's Nightcaps", owner: "Nadia", points: 389.2 },
  { rank: 3, name: "Marcus Deep", owner: "Marcus", points: 371.8 },
  { rank: 4, name: "June Gloom", owner: "June", points: 344.1 },
];

export default async function LandingPage() {
  const session = await auth();
  const signedIn = Boolean(session?.user);

  return (
    <main>
      <div className="shell">
        <header className="topbar">
          <Logo />
          <nav className="nav">
            <a className="hide-sm" href="#how">
              How it works
            </a>
            {signedIn ? (
              <Link className="btn btn-primary btn-sm" href="/dashboard">
                Open Freezer
              </Link>
            ) : (
              <>
                <Link href="/login">Sign in</Link>
                <Link className="btn btn-primary btn-sm" href="/register">
                  Start a league
                </Link>
              </>
            )}
          </nav>
        </header>

        <section className="hero">
          <div>
            <p className="eyebrow">NBA · head-to-head · live scoring</p>
            <h1 style={{ marginTop: 14 }}>
              Fantasy basketball,
              <br />
              <span>kept at zero degrees.</span>
            </h1>
            <p className="lede">
              Draft a roster, set a lineup, and watch the points land in real time as the
              slate plays out. No refresh button, no waiting for Tuesday morning
              stat corrections.
            </p>
            <div className="cta-row">
              <Link className="btn btn-primary" href={signedIn ? "/dashboard" : "/register"}>
                {signedIn ? "Go to your leagues" : "Create your league"}
              </Link>
              <Link className="btn" href="/login">
                I have an invite code
              </Link>
            </div>
            <div className="hero-meta">
              <span>ESPN box scores</span>
              <span>Head-to-head weeks</span>
              <span>Self-hosted</span>
            </div>
          </div>

          <div className="board" aria-hidden="true">
            <div className="board-head">
              <span>The Deep Freeze · W12</span>
              <span className="pill pill-live">
                <span className="dot dot-live" /> live
              </span>
            </div>
            {BOARD.map((row) => (
              <div className="board-row" key={row.rank}>
                <span className="board-rank">{row.rank}</span>
                <span>
                  <span className="board-name">{row.name}</span>
                  <br />
                  <span className="board-owner">{row.owner}</span>
                </span>
                <span className={`board-points${row.rank === 1 ? " lead" : ""}`}>
                  {row.points.toFixed(1)}
                </span>
              </div>
            ))}
            <div className="board-foot">
              <span>Q3 · 4:12 · NYK 88 MIA 84</span>
              <span>updated 6s ago</span>
            </div>
          </div>
        </section>

        <section className="section" id="how">
          <div className="section-head">
            <p className="eyebrow">The season in three moves</p>
            <h2>Draft. Set. Watch it move.</h2>
            <p className="lede">
              Freezer is built for the part of fantasy that actually matters: the two hours
              when your guys are on the floor.
            </p>
          </div>
          <div className="grid-3">
            <div className="step">
              <span className="step-num">01 / DRAFT</span>
              <h3>Snake draft, no babysitting</h3>
              <p>
                Invite the group, start the clock, and let autopick cover anyone who wanders
                off. Every pick hits the board instantly.
              </p>
            </div>
            <div className="step">
              <span className="step-num">02 / LINEUP</span>
              <h3>Nine starters, three bench</h3>
              <p>
                Set a lineup per day or let the optimiser sort it. Slots lock when a player
                tips off, the way it should be.
              </p>
            </div>
            <div className="step">
              <span className="step-num">03 / LIVE</span>
              <h3>Points land as they happen</h3>
              <p>
                A polling worker pulls box scores every twenty seconds, rescoring every
                league and pushing the board over websockets.
              </p>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <p className="eyebrow">Under the hood</p>
            <h2>One compose file, the whole operation.</h2>
            <p className="lede">
              Next.js and Auth.js up front, NestJS for the API and scoring, Postgres for the
              relational truth, Redis and BullMQ for the live work, Nginx in front.
            </p>
          </div>
          <div className="stack">
            {[
              "next.js",
              "auth.js",
              "nestjs",
              "postgres",
              "redis",
              "bullmq",
              "socket.io",
              "nginx",
              "docker compose",
            ].map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        </section>

        <footer className="footer">
          <span>Freezer · an occiderunt project</span>
          <span>Built for one league and the people in it.</span>
        </footer>
      </div>
    </main>
  );
}
