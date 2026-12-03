import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  CircleCheck,
  Clock3,
  FileText,
  Layers,
  LayoutDashboard,
  Menu,
  RotateCcw,
  Target,
  X,
} from "lucide-react";
import { useAuth } from "../auth/auth-context";
import "./landing.css";

const features = [
  {
    icon: BookOpen,
    title: "Problem management",
    description:
      "Keep the problems you practice in one thoughtful, organised space.",
  },
  {
    icon: FileText,
    title: "Learning notes",
    description:
      "Capture the approach, the hard parts, and the mistakes worth remembering.",
  },
  {
    icon: Layers,
    title: "Topic organisation",
    description:
      "Build a clear hierarchy of topics and connect each problem to the right concepts.",
  },
  {
    icon: CalendarClock,
    title: "Revision workflow",
    description:
      "Schedule your own reviews and see what is due or overdue at a glance.",
  },
  {
    icon: RotateCcw,
    title: "Revision history",
    description:
      "See completed and skipped revisions, and reschedule pending ones when plans change.",
  },
  {
    icon: Target,
    title: "Progress dashboard",
    description:
      "Follow your problem collection, confidence, and revision progress over time.",
  },
];

const steps = [
  {
    title: "Add a problem",
    text: "Save a problem with its platform, difficulty, and topics.",
  },
  {
    title: "Record the lesson",
    text: "Write down what clicked and what you would do differently.",
  },
  {
    title: "Schedule a revision",
    text: "Choose when you want to come back to it.",
  },
  {
    title: "Review your progress",
    text: "Revisit your notes and record your confidence.",
  },
];

function Logo({ light = false }) {
  return (
    <span className={`landing-logo ${light ? "landing-logo-light" : ""}`}>
      <span className="landing-logo-mark">
        <Layers size={19} strokeWidth={2} aria-hidden="true" />
      </span>
      <span>Recall</span>
    </span>
  );
}

function ProductPreview({ compact = false }) {
  return (
    <div
      className={`preview ${compact ? "preview-compact" : ""}`}
      aria-label="Illustrative example of the Recall dashboard"
    >
      <div className="preview-top">
        <div className="preview-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <span>recall / dashboard</span>
        <span className="preview-example">Example workspace</span>
      </div>
      <div className="preview-app">
        <aside className="preview-sidebar" aria-hidden="true">
          <Logo light />
          <div className="preview-workspace">WORKSPACE</div>
          <div className="preview-nav active">
            <LayoutDashboard size={14} /> Dashboard
          </div>
          <div className="preview-nav">
            <BookOpen size={14} /> Problems
          </div>
          <div className="preview-nav">
            <Layers size={14} /> Topics
          </div>
          <div className="preview-nav">
            <RotateCcw size={14} /> Revisions
          </div>
          <div className="preview-nav">
            <Target size={14} /> Progress
          </div>
          <div className="preview-sidebar-bottom">
            A little progress,
            <br />
            every day.
          </div>
        </aside>
        <div className="preview-content">
          <div className="preview-heading">
            <div>
              <span className="preview-eyebrow">YOUR WORKSPACE</span>
              <h3>Dashboard</h3>
              <p>A clearer view of your practice.</p>
            </div>
            <span className="preview-avatar">R</span>
          </div>
          <div className="preview-metrics">
            {[
              ["Problems", "48", BookOpen],
              ["Due revisions", "4", CalendarClock],
              ["Overdue", "1", Clock3],
              ["Completed", "26", CircleCheck],
            ].map(([label, value, Icon]) => (
              <div className="preview-metric" key={label}>
                <div>
                  <span>{label}</span>
                  <Icon size={14} aria-hidden="true" />
                </div>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="preview-grid">
            <div className="preview-panel">
              <div className="preview-panel-head">
                <div>
                  <strong>Due revisions</strong>
                  <small>Ready when you are</small>
                </div>
                <span>
                  View all <ArrowRight size={11} />
                </span>
              </div>
              {[
                ["Two Sum", "Arrays · Revision 2"],
                ["Valid Parentheses", "Stacks · Revision 1"],
                ["Binary Search", "Searching · Revision 3"],
              ].map(([name, detail], index) => (
                <div className="preview-row" key={name}>
                  <span className="preview-row-icon">
                    <RotateCcw size={13} />
                  </span>
                  <span>
                    <b>{name}</b>
                    <small>{detail}</small>
                  </span>
                  <em>{index === 0 ? "Overdue" : "Due"}</em>
                </div>
              ))}
            </div>
            <div className="preview-panel">
              <div className="preview-panel-head">
                <div>
                  <strong>Recently added</strong>
                  <small>Problems in your workspace</small>
                </div>
                <span>
                  View all <ArrowRight size={11} />
                </span>
              </div>
              {[
                ["Merge Intervals", "Medium"],
                ["Invert Binary Tree", "Easy"],
                ["Climbing Stairs", "Easy"],
              ].map(([name, level]) => (
                <div className="preview-row" key={name}>
                  <span className="preview-row-icon muted">
                    <BookOpen size={13} />
                  </span>
                  <span>
                    <b>{name}</b>
                    <small>LeetCode</small>
                  </span>
                  <em className={level === "Medium" ? "medium" : ""}>
                    {level}
                  </em>
                </div>
              ))}
            </div>
          </div>
          <div className="preview-bottom">
            <div>
              <span className="preview-bottom-icon">
                <Layers size={14} />
              </span>
              <span>
                <b>Topics</b>
                <small>Arrays / Two pointers · Trees / Traversal</small>
              </span>
            </div>
            <div>
              <span className="preview-bottom-icon">
                <FileText size={14} />
              </span>
              <span>
                <b>Learning note</b>
                <small>Revisit the invariant before coding.</small>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  const { isAuthenticated } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const destination = isAuthenticated ? "/dashboard" : "/register";

  useEffect(() => {
    document.title = "Recall — DSA Learning & Revision Tracker";
  }, []);

  return (
    <div className="landing" id="top">
      <a className="landing-skip" href="#main-content">
        Skip to content
      </a>
      <header className="landing-header">
        <div className="landing-container landing-nav">
          <Link
            to="/"
            aria-label="Recall home"
            onClick={() => setMenuOpen(false)}
          >
            <Logo light />
          </Link>
          <nav className="landing-desktop-nav" aria-label="Main navigation">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#about">About</a>
          </nav>
          <div className="landing-nav-actions">
            <Link to="/login" className="landing-login">
              Log in
            </Link>
            <Link
              to={destination}
              className="landing-button landing-button-light"
            >
              {isAuthenticated ? "Dashboard" : "Get started"}{" "}
              <ArrowRight size={16} />
            </Link>
          </div>
          <button
            className="landing-menu-button"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="landing-mobile-nav"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
        {menuOpen && (
          <nav
            id="landing-mobile-nav"
            className="landing-mobile-nav"
            aria-label="Mobile navigation"
          >
            <a href="#features" onClick={() => setMenuOpen(false)}>
              Features
            </a>
            <a href="#how-it-works" onClick={() => setMenuOpen(false)}>
              How it works
            </a>
            <a href="#about" onClick={() => setMenuOpen(false)}>
              About
            </a>
            <Link to="/login" onClick={() => setMenuOpen(false)}>
              Log in
            </Link>
            <Link to={destination} onClick={() => setMenuOpen(false)}>
              {isAuthenticated ? "Go to dashboard" : "Get started"}{" "}
              <ArrowRight size={16} />
            </Link>
          </nav>
        )}
      </header>

      <main id="main-content">
        <section className="landing-hero">
          <div className="landing-container hero-grid">
            <div className="hero-copy">
              <div className="hero-kicker">
                <span className="kicker-dot" /> A BETTER WAY TO PRACTICE
              </div>
              <h1>
                Don’t just solve.
                <br />
                <span>Remember.</span>
              </h1>
              <p>
                Your personal space to organise DSA practice, understand your
                mistakes, and build a revision habit that makes concepts stick.
              </p>
              <div className="hero-actions">
                <Link
                  className="landing-button landing-button-mint"
                  to={destination}
                >
                  Start learning <ArrowRight size={18} />
                </Link>
                <a
                  className="landing-button landing-button-outline"
                  href="#features"
                >
                  Explore features <ArrowDown size={16} />
                </a>
              </div>
              <div className="hero-note">
                <span>
                  <Check size={13} />
                </span>{" "}
                Built for practice that stays with you.
              </div>
            </div>
            <div className="hero-visual">
              <div className="hero-glow" />
              <ProductPreview compact />
              <div className="hero-floating">
                <span className="floating-icon">
                  <Check size={16} />
                </span>
                <span>
                  <strong>A little more clarity</strong>
                  <small>One revision at a time</small>
                </span>
              </div>
            </div>
          </div>
          <div className="landing-container hero-bottom">
            <span>YOUR PRACTICE, WITH PURPOSE</span>
            <span>
              BUILT FOR THE LONG GAME <ArrowDown size={14} />
            </span>
          </div>
        </section>

        <section className="landing-value landing-section" id="about">
          <div className="landing-container value-grid">
            <div>
              <p className="section-kicker">THE IDEA BEHIND RECALL</p>
              <h2>
                Solve it today.
                <br />
                <span>Remember it tomorrow.</span>
              </h2>
            </div>
            <div className="value-copy">
              <p>
                Solving is only the beginning. Without a place to revisit your
                thinking, yesterday’s breakthrough can feel like a brand-new
                problem.
              </p>
              <p>
                Recall brings your problems, insights and revisions together, so
                you can return to the concepts that need your attention.
              </p>
              <a href="#how-it-works" className="landing-text-link">
                See how it works <ArrowRight size={16} />
              </a>
            </div>
          </div>
          <div className="landing-container value-points">
            <div>
              <span>01</span>
              <p>
                Find the problems
                <br />
                you’ve solved before.
              </p>
            </div>
            <div>
              <span>02</span>
              <p>
                Keep the insights
                <br />
                behind each solution.
              </p>
            </div>
            <div>
              <span>03</span>
              <p>
                Return to weak concepts
                <br />
                with a plan.
              </p>
            </div>
          </div>
        </section>

        <section className="landing-features landing-section" id="features">
          <div className="landing-container">
            <div className="section-intro">
              <div>
                <p className="section-kicker">A WORKSPACE FOR LEARNING</p>
                <h2>
                  More than a list
                  <br />
                  of problems.
                </h2>
              </div>
              <p>
                Everything you need to turn practice into understanding, all in
                one place.
              </p>
            </div>
            <div className="features-grid">
              {features.map(({ icon: Icon, title, description }) => (
                <article className="feature-card" key={title}>
                  <div className="feature-icon">
                    <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
                  </div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-how landing-section" id="how-it-works">
          <div className="landing-container">
            <div className="how-heading">
              <p className="section-kicker">HOW IT WORKS</p>
              <h2>
                A simple loop.
                <br />
                <span>Better understanding.</span>
              </h2>
              <p>
                Make reflection and revision a natural part of your practice.
              </p>
            </div>
            <div className="steps-grid">
              {steps.map((step, index) => (
                <article className="step" key={step.title}>
                  <div className="step-marker">
                    <span>{String(index + 1).padStart(2, "0")}</span>
                  </div>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-showcase landing-section">
          <div className="landing-container">
            <div className="showcase-heading">
              <div>
                <p className="section-kicker">MEET YOUR WORKSPACE</p>
                <h2>
                  Clarity for the
                  <br />
                  work you put in.
                </h2>
              </div>
              <p>
                Your practice, your notes, your next review. A calmer way to see
                where you are and what to revisit.
              </p>
            </div>
            <ProductPreview />
            <p className="preview-caption">
              Illustrative workspace with example data.
            </p>
          </div>
        </section>

        <section className="landing-cta">
          <div className="landing-container cta-inner">
            <div>
              <p className="section-kicker">KEEP WHAT YOU LEARN</p>
              <h2>
                Build a habit
                <br />
                of remembering.
              </h2>
              <p>
                Make every solved problem part of your long-term learning
                journey.
              </p>
            </div>
            <Link
              className="landing-button landing-button-mint"
              to={destination}
            >
              Get started <ArrowRight size={18} />
            </Link>
          </div>
        </section>
      </main>
      <footer className="landing-footer">
        <div className="landing-container footer-main">
          <div>
            <Link to="/" aria-label="Recall home">
              <Logo light />
            </Link>
            <p>
              A thoughtful home for your
              <br />
              DSA practice and revision.
            </p>
          </div>
          <nav aria-label="Footer navigation">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#about">About</a>
            <Link to="/login">Log in</Link>
          </nav>
        </div>
        <div className="landing-container footer-bottom">
          <span>© {new Date().getFullYear()} Recall</span>
          <span>Made for the learning in between.</span>
        </div>
      </footer>
    </div>
  );
}
