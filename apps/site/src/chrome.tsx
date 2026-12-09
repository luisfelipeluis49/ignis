/** Header and footer shared by every page (redesign canvas, Home). */
export function SiteNav() {
  return (
    <div style="position: sticky; top: 0; z-index: 30; padding: 14px 16px 0">
      <nav
        aria-label="Main"
        style="max-width: 1200px; margin: 0 auto; height: 64px; box-sizing: border-box; padding: 0 8px 0 20px; display: flex; align-items: center; gap: 24px; border-radius: 999px; background: rgba(255,255,255,0.8); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border: 1px solid #E3E1DA; box-shadow: 0 12px 32px -22px rgba(14,14,13,0.45)"
      >
        <a
          href="/"
          aria-label="IgnisTalks home"
          style="display: flex; align-items: center; gap: 10px; text-decoration: none"
        >
          <svg
            style="width: 22px; height: 27px; display: block"
            viewBox="6 2 36 43.75"
            aria-hidden="true"
          >
            <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
            <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"></path>
            <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
            <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"></path>
            <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
          </svg>
          <span class="disp" style="font-size: 21px">
            Ignis
          </span>
        </a>
        <div class="hide-sm" style="display: flex; gap: 14px; margin-left: 8px">
          <a class="navlink" href="/product">
            Product
          </a>
          <a class="navlink" href="/#languages">
            Languages
          </a>
          <a class="navlink" href="/pricing">
            Pricing
          </a>
          <a class="navlink" href="/roadmap">
            Roadmap
          </a>
          <a class="navlink" href="/company">
            Company
          </a>
        </div>
        <a
          class="btn-fire"
          href="/#pilot"
          style="margin-left: auto; height: 46px; padding: 0 20px; font-size: 14px"
        >
          Book a pilot
          <svg
            class="arr"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14"></path>
            <path d="m13 6 6 6-6 6"></path>
          </svg>
        </a>
      </nav>
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer style="border-top: 1px solid #E3E1DA; overflow: hidden">
      <div style="padding: 56px 64px 0; display: flex; flex-wrap: wrap; gap: 40px; justify-content: space-between">
        <p style="margin: 0; max-width: 320px; font-size: 15px; line-height: 1.55; color: #5E5C57">
          IgnisTalks builds cross-cultural communication intelligence for global teams.
        </p>
        <div style="display: flex; gap: 64px; flex-wrap: wrap; font-size: 14px">
          <div style="display: flex; flex-direction: column; gap: 10px">
            <b>Product</b>
            <a href="/product">Product</a>
            <a href="/#languages">Languages</a>
            <a href="/pricing">Pricing</a>
            <a href="/#pilot">Book a pilot</a>
          </div>
          <div style="display: flex; flex-direction: column; gap: 10px">
            <b>Company</b>
            <a href="/company">About</a>
            <a href="/roadmap">Roadmap</a>
            <a href="/product#privacy">Privacy</a>
          </div>
        </div>
      </div>
      <div
        style="display: flex; align-items: flex-end; gap: 2vw; padding: 40px 64px 0; margin-bottom: -4.2vw"
        aria-hidden="true"
      >
        <svg
          style="width: 14vw; height: 17vw; display: block; flex-shrink: 0"
          viewBox="6 2 36 43.75"
          aria-hidden="true"
        >
          <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
          <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"></path>
          <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
          <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"></path>
          <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
        </svg>
        <span
          class="disp"
          style="font-size: 22vw; line-height: 0.8; color: #0A1F44; display: inline-flex"
        >
          <span class="fl">I</span>
          <span class="fl">g</span>
          <span class="fl">n</span>
          <span class="fl">i</span>
          <span class="fl">s</span>
        </span>
      </div>
      <div style="position: relative; background: #F6F6F3; border-top: 1px solid #E3E1DA; padding: 20px 64px; font-size: 13px; color: #5E5C57; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px">
        <span>© 2026 IgnisTalks</span>
        <span>Made for conversations that matter</span>
      </div>
    </footer>
  );
}
