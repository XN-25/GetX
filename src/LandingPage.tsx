import {
  ArrowDown,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  PackageCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import appIconUrl from '../src-tauri/icons/app-icon-squircle.png';
import './landing.css';

const releaseUrl = 'https://github.com/XN-25/GetX/releases/latest';

function ProductWindow() {
  const apps = [
    ['V', 'Visual Studio Code', 'Microsoft', '#3178c6'],
    ['F', 'Firefox', 'Mozilla', '#ff7139'],
    ['S', 'Spotify', 'Spotify', '#1ed760'],
    ['D', 'Discord', 'Discord', '#5865f2'],
  ];

  return (
    <div className="product-window" aria-label="GetX app interface preview">
      <div className="window-chrome">
        <div className="window-dots"><span /><span /><span /></div>
        <span className="window-title">GetX</span>
      </div>
      <div className="window-body">
        <aside className="window-sidebar">
          <img src={appIconUrl} alt="" />
          {['Discover', 'Updates', 'Installed', 'Packs'].map((item, index) => (
            <div className={index === 0 ? 'active' : ''} key={item}>
              <span />
              {item}
            </div>
          ))}
        </aside>
        <main className="window-main">
          <div className="window-search">
            <Search size={14} />
            <span>Search apps</span>
          </div>
          <p className="window-eyebrow">Recommended</p>
          <h3>Discover great apps</h3>
          <div className="window-app-grid">
            {apps.map(([initial, name, publisher, color]) => (
              <div className="window-app" key={name}>
                <div className="app-logo" style={{ background: color }}>{initial}</div>
                <div>
                  <strong>{name}</strong>
                  <span>{publisher}</span>
                </div>
                <button>Get</button>
              </div>
            ))}
          </div>
        </main>
      </div>
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="landing-page">
      <nav className="landing-nav" aria-label="Primary navigation">
        <a className="brand" href="#" aria-label="GetX home">
          <img src={appIconUrl} alt="" />
          <span>GetX</span>
        </a>
        <div className="nav-links">
          <a href="#features">Features</a>
          <a href="#safety">Safety</a>
          <a href="#updates">Updates</a>
        </div>
        <a className="nav-download" href={releaseUrl}>
          <Download size={15} />
          Download
        </a>
      </nav>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-kicker"><Sparkles size={14} /> Built for Windows</div>
            <h1>Your apps.<br /><span>One simple place.</span></h1>
            <p>
              Discover, install, update, and manage Windows apps without hunting through the web.
              GetX makes every app feel just a click away.
            </p>
            <div className="hero-actions">
              <a className="primary-button" href={releaseUrl}>
                <Download size={18} />
                Download for Windows
              </a>
              <a className="secondary-button" href="#features">
                Explore features
                <ArrowRight size={17} />
              </a>
            </div>
            <div className="hero-meta">
              <span><Check size={14} /> Free</span>
              <span><Check size={14} /> Windows 10 / 11</span>
              <span><Check size={14} /> Open source</span>
            </div>
          </div>
          <div className="hero-visual">
            <div className="visual-glow" />
            <ProductWindow />
          </div>
        </section>

        <section className="trust-strip" aria-label="GetX highlights">
          <div><strong>1-click</strong><span>Installation</span></div>
          <div><strong>Auto</strong><span>App updates</span></div>
          <div><strong>16+</strong><span>Curated apps</span></div>
          <div><strong>Live</strong><span>WinGet search</span></div>
        </section>

        <section className="feature-section" id="features">
          <div className="section-heading">
            <p>Everything you need</p>
            <h2>From discovery to update,<br />without the busywork.</h2>
          </div>
          <div className="feature-grid">
            <article className="feature-card feature-card-large">
              <div className="feature-icon"><Search size={22} /></div>
              <h3>Find it in seconds</h3>
              <p>Search the live WinGet catalog or browse a carefully curated collection of useful apps.</p>
              <div className="search-demo">
                <Search size={18} />
                <span>Video editor</span>
                <span className="search-result">DaVinci Resolve</span>
              </div>
            </article>
            <article className="feature-card" id="updates">
              <div className="feature-icon blue"><RefreshCw size={22} /></div>
              <h3>Updates stay in control</h3>
              <p>Choose notify, auto-update, or never for every app. GetX follows your preference.</p>
              <div className="update-demo">
                <div><PackageCheck size={18} /><span>Firefox</span><b>Up to date</b></div>
                <div><PackageCheck size={18} /><span>Spotify</span><b className="available">Update</b></div>
              </div>
            </article>
            <article className="feature-card" id="safety">
              <div className="feature-icon green"><ShieldCheck size={22} /></div>
              <h3>Know what is safe</h3>
              <p>Review signature status and unused apps to keep your Windows setup clean and secure.</p>
              <div className="safety-demo">
                <div className="safety-ring"><span>92</span></div>
                <div><strong>System health</strong><span>Excellent</span></div>
              </div>
            </article>
            <article className="feature-card feature-card-wide">
              <div>
                <div className="feature-icon purple"><Zap size={22} /></div>
                <h3>Set up a new PC faster</h3>
                <p>Save an app list, share it, or import it in one step with starter packs and deep links.</p>
                <a href={releaseUrl}>Get started <ChevronRight size={16} /></a>
              </div>
              <div className="pack-demo">
                {[
                  ['VS', '#3178c6'],
                  ['FF', '#ff7139'],
                  ['DC', '#5865f2'],
                  ['SP', '#1ed760'],
                ].map(([label, color]) => (
                  <div key={label} style={{ background: color }}>{label}</div>
                ))}
                <span>+</span>
              </div>
            </article>
          </div>
        </section>

        <section className="download-section">
          <img src={appIconUrl} alt="GetX app icon" />
          <h2>A better way to manage apps.</h2>
          <p>Free for Windows 10 and Windows 11.</p>
          <a className="primary-button" href={releaseUrl}>
            <ArrowDown size={18} />
            Download GetX
          </a>
        </section>
      </main>

      <footer>
        <a className="brand" href="#">
          <img src={appIconUrl} alt="" />
          <span>GetX</span>
        </a>
        <p>Copyright © 2026 XN-25</p>
        <div>
          <a href="https://github.com/XN-25/GetX">GitHub</a>
          <a href={releaseUrl}>Releases</a>
        </div>
      </footer>
    </div>
  );
}
