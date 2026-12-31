import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

test('homepage feeds are rendered by the home React bundle', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const packageJson = readFileSync('package.json', 'utf8');

  assert.match(packageJson, /"build:home": "vite build --config vite\.home\.config\.mjs"/);
  assert.match(packageJson, /"build": "npm run build:home && npm run build:public && npm run build:admin && npm run build:tee-sign-preview && npm run build:score && npm run build:members"/);
  assert.ok(existsSync('vite.home.config.mjs'));
  assert.equal(existsSync('home-feeds.js'), false);
  assert.equal(existsSync('home-feed-parse.js'), false);
  assert.match(html, /id="homeReactEventsApp"/);
  assert.match(html, /id="homeReactTournamentsApp"/);
  assert.match(html, /<div id="homeReactEventsApp"><\/div>/);
  assert.match(html, /<div id="homeReactTournamentsApp"><\/div>/);
  assert.match(html, /<script type="module" src="home-app\/home-app\.js\?v=205"><\/script>/);
  assert.doesNotMatch(html, /<script type="module" src="home-feeds\.js"><\/script>/);
  assert.doesNotMatch(html, /<div id="homeReactEventsApp"><div class="event-list">/);
  assert.doesNotMatch(html, /<div id="homeReactTournamentsApp"><div class="tournament-list">/);
  assert.doesNotMatch(html, /<p>Loading events\.\.\.<\/p>|<p>Loading tournaments\.\.\.<\/p>/);
});

test('home React feed components own events and tournaments without DOM fallbacks', () => {
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const panels = readFileSync('src/home-app/feed-panels.js', 'utf8');

  assert.match(main, /createRoot\(eventsMount\)\.render\(h\(HomeEventsFeed\)\)/);
  assert.match(main, /createRoot\(tournamentsMount\)\.render\(h\(AreaTournamentsFeed\)\)/);
  assert.match(panels, /export function HomeEventsFeed/);
  assert.match(panels, /export function AreaTournamentsFeed/);
  assert.match(panels, /data-react-home-events/);
  // Area Tournaments: PDGA's API (the Worker's /pdga-events), names linked to pdga.com, PDGA credited.
  assert.match(panels, /fetch\(`\$\{resolveApiBase\(\)\}\/pdga-events\?\$\{query\}`/);
  assert.match(panels, /h\(PdgaLink, \{ as: "h3", className: "tournament-name", href: tournament\.pdgaUrl/);
  assert.match(panels, /h\(PdgaCredit, \{ key: "pdga-credit" \}\)/);
  assert.doesNotMatch(panels, /docs\.google\.com\/spreadsheets\/d\/e\/2PACX-1vRz6V6|discgolfscene/);
  assert.match(panels, /safeExternalUrl/);
  assert.match(panels, /ChevronDown/);
  assert.match(panels, /MapPin/);
  assert.doesNotMatch(panels, /document\.|innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement/);
  assert.doesNotMatch(panels, /📍|🏆|🥏/);
});

test('home React bundle owns the course modal instead of inline DOM injection', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const courseModal = readFileSync('src/home-app/course-modal.js', 'utf8');

  assert.match(html, /id="homeReactCourseModalApp"/);
  assert.doesNotMatch(html, /insertAdjacentHTML\('beforeend',mh\)|modalCourseName|modalUdisc|modalDirections|modalYoutube|id="courseModal"/);
  assert.match(main, /createRoot\(courseModalMount\)\.render\(h\(CourseModal\)\)/);
  assert.match(courseModal, /export function CourseModal/);
  assert.match(courseModal, /data-react-course-modal/);
  assert.match(courseModal, /useAccessibleDialog/);
  assert.match(courseModal, /createPortal/);
  assert.match(courseModal, /h\(\s*"dialog"/);
  assert.match(courseModal, /aria-disabled/);
  assert.match(courseModal, /safeExternalUrl/);
  assert.match(courseModal, /MapPin/);
  assert.match(courseModal, /Navigation/);
  assert.doesNotMatch(courseModal, /innerHTML|insertAdjacentHTML|document\.createElement|replaceChildren|modalCourseName|modalUdisc|modalDirections|modalYoutube/);
  assert.doesNotMatch(courseModal, /📍|▶|→/);
});

test('home React bundle owns the course carousel cards', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const courses = readFileSync('src/home-app/courses-app.js', 'utf8');
  const courseModal = readFileSync('src/home-app/course-modal.js', 'utf8');

  assert.match(html, /<section id="courses">[\s\S]*id="homeReactCoursesApp"[\s\S]*<\/section>/);
  assert.doesNotMatch(html, /<div class="course-card"/);
  assert.doesNotMatch(html, /data-course="ECU North Rec Complex"/);
  assert.match(main, /import \{ HomeCoursesApp \} from "\.\/courses-app\.js"/);
  assert.match(main, /const coursesMount = document\.getElementById\("homeReactCoursesApp"\)/);
  assert.match(main, /createRoot\(coursesMount\)\.render\(h\(HomeCoursesApp\)\)/);
  assert.match(courses, /export function HomeCoursesApp/);
  assert.match(courses, /data-react-home-courses/);
  assert.match(courses, /COURSE_SLIDES/);
  assert.match(courses, /className: "course-card"/);
  assert.match(courses, /"data-course": course\.course/);
  assert.match(courses, /role: "button"/);
  assert.match(courses, /tabIndex: 0/);
  assert.match(courses, /MapPin/);
  assert.match(courses, /Disc3/);
  assert.match(courses, /course-conditions-model/);
  assert.match(courses, /useCourseConditionsState/);
  assert.match(readFileSync('src/shared/course-conditions-model.js', 'utf8'), /\/course-conditions/);
  assert.match(courses, /matchCourseCondition/);
  assert.match(courses, /course-condition-badge/);
  assert.match(html, /\.course-condition-badge/);
  assert.match(courseModal, /closest\("\.course-card\[data-course\]"\)/);
  assert.doesNotMatch(courses, /document\.|innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=/);
  assert.doesNotMatch(courses, /📍|🥏|‹|›/);
});

test('home React bundle owns membership contact and footer sections', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const community = readFileSync('src/home-app/community-sections.js', 'utf8');

  assert.match(html, /<section id="membership">[\s\S]*id="homeReactMembershipApp"[\s\S]*<\/section>/);
  assert.match(html, /<section id="contact">[\s\S]*id="homeReactContactApp"[\s\S]*<\/section>/);
  assert.match(html, /id="homeReactFooterApp"/);
  assert.doesNotMatch(html, /class="membership-content"|class="membership-perks"|class="contact-box"|<footer><p>&copy;/);
  assert.doesNotMatch(html, /🏆|💬|🎯|📊|📧|📱|📍/);
  assert.match(main, /import \{ HomeContactSection, HomeFooter, HomeMembershipSection \} from "\.\/community-sections\.js"/);
  assert.match(main, /createRoot\(membershipMount\)\.render\(h\(HomeMembershipSection\)\)/);
  assert.match(main, /createRoot\(contactMount\)\.render\(h\(HomeContactSection\)\)/);
  assert.match(main, /createRoot\(footerMount\)\.render\(h\(HomeFooter\)\)/);
  assert.match(community, /export function HomeMembershipSection/);
  assert.match(community, /gvdg-members\.html#apply/);
  assert.match(community, /Pay \$15 dues/);
  assert.match(community, /Create member login/);
  assert.match(community, /export function HomeContactSection/);
  assert.match(community, /export function HomeFooter/);
  assert.match(community, /data-react-home-membership/);
  assert.match(community, /data-react-home-contact/);
  assert.match(community, /data-react-home-footer/);
  assert.match(community, /footer-links/);
  assert.match(community, /href: "score.html"/);
  assert.match(community, /safeExternalUrl/);
  assert.match(community, /Trophy/);
  assert.match(community, /MessageCircle/);
  assert.match(community, /Target/);
  assert.match(community, /ChartNoAxesColumnIncreasing/);
  assert.match(community, /Mail/);
  assert.match(community, /Smartphone/);
  assert.match(community, /MapPin/);
  assert.match(community, /mailto:greenvillediscgolf@gmail\.com/);
  assert.doesNotMatch(community, /document\.|innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=/);
  assert.doesNotMatch(community, /🏆|💬|🎯|📊|📧|📱|📍|&copy;/);
  assert.match(community, /TJ Braley/);
  assert.match(community, /157256/);
  assert.match(community, /https:\/\/www\.pdga\.com\/player\/157256/);
  assert.match(community, /footer-photo-credit/);
});

test('home React bundle owns hero and about sections', () => {
  const rawHtml = readFileSync('index.html', 'utf8');
  const html = `${rawHtml}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const heroAbout = readFileSync('src/home-app/hero-about-app.js', 'utf8');
  const bodyMarkup = rawHtml.slice(rawHtml.indexOf('<body'));

  assert.match(html, /id="homeReactHeroApp"/);
  assert.match(html, /<section id="about">[\s\S]*id="homeReactAboutApp"[\s\S]*<\/section>/);
  assert.doesNotMatch(bodyMarkup, /<section class="hero"|class="hero-content"|class="about-carousel-container"|board-member-icon|🥏|💰|‹|›/);
  assert.match(main, /import \{ HomeAboutSection, HomeHeroSection \} from "\.\/hero-about-app\.js"/);
  assert.match(main, /createRoot\(heroMount\)\.render\(h\(HomeHeroSection\)\)/);
  assert.match(main, /createRoot\(aboutMount\)\.render\(h\(HomeAboutSection\)\)/);
  assert.match(heroAbout, /export function HomeHeroSection/);
  assert.match(heroAbout, /export function HomeAboutSection/);
  assert.match(heroAbout, /data-react-home-hero/);
  assert.match(heroAbout, /data-react-home-about/);
  assert.match(heroAbout, /href: "score.html"/);
  assert.match(heroAbout, /Keep score/);
  assert.match(heroAbout, /cta-button-ghost/);
  assert.match(heroAbout, /#membership/);
  assert.match(html, /\.hero-actions, \.membership-actions \{ flex-direction: column/);
  assert.match(html, /\.cta-button-ghost/);
  assert.match(html, /\.hero \.carousel-arrow \{ display: none; \}/);
  assert.match(html, /linear-gradient\(180deg, rgba\(15, 15, 30, 0\.28\)/);
  assert.match(html, /Club events and registration/);
  const eventsSectionMatch = html.match(/<section id="events">[\s\S]*?<\/section>/);
  assert.ok(eventsSectionMatch, "#events section present");
  assert.match(html, /class="events-footer-host">Want to host an event\? <a href="#contact">Contact us<\/a><\/p>/);
  assert.doesNotMatch(eventsSectionMatch[0], /<span aria-hidden="true">·<\/span>/);
  const homePolishSections = readFileSync("home-polish-sections.css", "utf8");
  assert.match(homePolishSections, /#events \.events-footer-links/);
  assert.match(homePolishSections, /#events \.events-footer-host/);
  assert.match(html, /#about \.about-content \.stats-grid \{ margin-top: 0; \}/);
  assert.match(heroAbout, /nextCircularIndex/);
  assert.match(heroAbout, /window\.setInterval/);
  assert.match(heroAbout, /onMouseEnter: \(\) => setPaused\(true\)/);
  assert.match(heroAbout, /useSwipe/);
  assert.match(heroAbout, /useAnimatedCount/);
  assert.match(heroAbout, /prefers-reduced-motion/);
  assert.match(heroAbout, /Five courses in town/);
  assert.match(heroAbout, /Meet Our Board/);
  assert.match(heroAbout, /board-members-grid/);
  assert.match(heroAbout, /value: 22/);
  assert.match(heroAbout, /Disc3/);
  assert.match(heroAbout, /CircleDollarSign/);
  assert.match(heroAbout, /TJ Braley/);
  assert.match(heroAbout, /157256/);
  assert.match(heroAbout, /https:\/\/www\.pdga\.com\/player\/157256/);
  assert.match(heroAbout, /hero-photo-credit/);
  assert.doesNotMatch(heroAbout, /carousel-slide-about|about-carousel|AboutIndicator/);
  assert.doesNotMatch(heroAbout, /document\.|innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|data-count/);
  assert.doesNotMatch(heroAbout, /🥏|💰|‹|›/);
});

test('home React bundle owns theme and back-to-top controls', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const controls = readFileSync('src/home-app/page-controls.js', 'utf8');

  assert.match(html, /id="homeReactBackToTopApp"/);
  assert.match(html, /\.back-to-top\s*\{[^}]*display:\s*flex/);
  assert.doesNotMatch(html, /\.back-to-top\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(html, /homeReactThemeToggleApp|class="theme-icon"|id="backToTop"|themeIcon\.textContent|getElementById\('backToTop'\)/);
  assert.doesNotMatch(main, /themeToggleMount/);
  assert.match(main, /createRoot\(backToTopMount\)\.render\(h\(HomeBackToTop\)\)/);
  assert.match(controls, /export function HomeThemeToggle/);
  assert.match(controls, /export function HomeBackToTop/);
  assert.match(controls, /PlayerThemeToggle/);
  const themeChrome = readFileSync('src/shared/player-theme-chrome.js', 'utf8');
  assert.match(themeChrome, /aria-pressed/);
  assert.match(themeChrome, /localStorage\.setItem\("theme", theme\)/);
  assert.match(controls, /window\.scrollTo\(\{ top: 0, behavior: "smooth" \}\)/);
  assert.match(controls, /ArrowUp/);
  assert.doesNotMatch(controls, /innerHTML|insertAdjacentHTML|document\.createElement|replaceChildren|themeIcon|backToTop|☀️|🌙|↑/);
});

test('home React bundle owns page chrome menu and header scroll state', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const chrome = readFileSync('src/home-app/page-chrome.js', 'utf8');

  assert.match(html, /id="homeReactPageChromeApp"/);
  assert.doesNotMatch(html, /<script src="nav\.js"|class="menu-toggle" aria-label="Toggle menu"|const menuToggle=|const header=document\.querySelector\('header'\)/);
  assert.match(main, /createRoot\(pageChromeMount\)\.render\(h\(HomePageChrome\)\)/);
  assert.match(chrome, /export function HomePageChrome/);
  assert.match(chrome, /data-react-home-chrome/);
  assert.match(chrome, /aria-expanded/);
  assert.match(chrome, /SiteNavItems/);
  assert.match(chrome, /HomeThemeToggle/);
  assert.match(chrome, /Menu, X/);
  assert.match(chrome, /window\.requestAnimationFrame\(update\)/);
  const siteNav = readFileSync('src/shared/site-nav.js', 'utf8');
  assert.match(siteNav, /href: "score.html"/);
  assert.match(siteNav, /Keep score/);
  assert.match(siteNav, /nav-donate/);
  assert.match(siteNav, /nav-more/);
  assert.match(siteNav, /SITE_NAV_PRIMARY = \[[\s\S]*Pro Shop[\s\S]*Members/);
  assert.doesNotMatch(siteNav, /SITE_NAV_MORE = \[[\s\S]*Pro Shop/);
  assert.doesNotMatch(chrome, /querySelector|classList|textContent\s*=|☰|✕|🌙|☀️/);
});

test('home React components own remaining homepage interactions without a selector controller', () => {
  const html = `${readFileSync('index.html', 'utf8')}\n${readFileSync('index-page.css', 'utf8')}`;
  const main = readFileSync('src/home-app/main.js', 'utf8');
  const heroAbout = readFileSync('src/home-app/hero-about-app.js', 'utf8');
  const courses = readFileSync('src/home-app/courses-app.js', 'utf8');
  const community = readFileSync('src/home-app/community-sections.js', 'utf8');
  const hooks = readFileSync('src/home-app/interaction-hooks.js', 'utf8');

  assert.ok(!existsSync('src/home-app/page-interactions.js'));
  assert.doesNotMatch(html, /id="homeReactInteractionsApp"|let currentSlide=|new IntersectionObserver|document\.querySelectorAll\('a\[href\^="#"]/);
  assert.doesNotMatch(main, /HomePageInteractions|page-interactions|interactionsMount|homeReactInteractionsApp/);
  assert.match(html, /html \{ scroll-behavior: smooth; \}/);
  assert.match(heroAbout, /window\.setInterval/);
  assert.match(heroAbout, /useAnimatedCount/);
  assert.match(heroAbout, /useRevealOnce/);
  assert.match(courses, /React\.useLayoutEffect/);
  assert.match(courses, /style: \{ transform: `translateX\(-\$\{current \* 100\}%\)` \}/);
  assert.match(community, /useRevealOnce/);
  assert.match(hooks, /export function useSwipe/);
  assert.match(hooks, /export function useRevealOnce/);
  assert.match(hooks, /export function useAnimatedCount/);
  assert.doesNotMatch(hooks, /innerHTML|insertAdjacentHTML|replaceChildren|document\.createElement|querySelector|classList|textContent\s*=|☰|✕|🌙|☀️|↑/);
});
