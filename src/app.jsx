import React, { useState, useEffect, useLayoutEffect, useRef, useContext, createContext } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, AnimatePresence, MotionConfig, useScroll, useTransform, useSpring, useReducedMotion, useMotionValueEvent, useAnimationFrame, useInView } from 'framer-motion';
import { ArrowUpRight, ArrowDown, ArrowRight, Play, X, Menu, Mail, Phone, MapPin, Linkedin, Briefcase, Download, Pause, Search, Plus, Minus, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import archive from './data/projects.json';
import brands from './data/brands.json';
import certificates from './data/certificates.json';
import profile from './data/profile.json';
import { ChatLauncher } from './chat/ChatLauncher.jsx';
import { startPageTracking, track } from './analytics.mjs';
import { createSwarm } from './swarm.js';
import './styles.css';
import './chat/chat.css';

const MotionContext = createContext(true);
const EASE = [0.22, 1, 0.36, 1];
const RESUME = './Asset/cv/Adarsh_Resume.pdf';
const WHATSAPP = 'https://wa.me/917385282434';
const categories = ['All', 'Full-Stack', 'Frontend', 'Backend', 'Mobile', 'DevOps', 'Open Source'];
const typeLabels = { 'Full-Stack': 'WEB APP', Frontend: 'FRONTEND', Backend: 'API / BACKEND', Mobile: 'MOBILE APP', DevOps: 'DEVOPS', 'Open Source': 'OPEN SOURCE' };
const featured = archive.filter(p => p.featured);
const { career, awards, skills, tools, education, contact } = profile;

// Career dates live in profile.json as "YYYY-MM" (end: null = current role); durations are worked out live.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parseMonth = value => { const [y, m] = value.split('-').map(Number); return { y, m }; };
const thisMonth = () => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 }; };
const monthsBetween = (start, end) => { const a = parseMonth(start), b = end ? parseMonth(end) : thisMonth(); return Math.max(1, (b.y - a.y) * 12 + (b.m - a.m) + 1); };
const monthLabel = value => { if (!value) return 'Present'; const { y, m } = parseMonth(value); return `${MONTHS[m - 1]} ${y}`; };
const durationLabel = months => { const y = Math.floor(months / 12), m = months % 12; return [y && `${y} yr${y > 1 ? 's' : ''}`, m && `${m} mo${m > 1 ? 's' : ''}`].filter(Boolean).join(' '); };
// profile.json lists companies and roles oldest first; the page shows the latest on top.
const companies = career.map(c => {
  const start = c.roles[0].start, end = c.roles[c.roles.length - 1].end;
  return { ...c, roles: [...c.roles].reverse(), start, end, current: !end, months: monthsBetween(start, end) };
}).reverse().map((c, i) => ({ ...c, num: String(i + 1).padStart(2, '0') }));
const YEARS = String(Math.floor(companies.reduce((n, c) => n + c.months, 0) / 6) / 2); // rounded down to half years, e.g. "2.5"
const CURRENT_ROLE = `${companies[0].company}:${companies[0].roles[0].title}`;

function Reveal({ children, className = '', delay = 0, as = 'div' }) {
  const enabled = useContext(MotionContext);
  const Component = motion[as];
  return <Component className={className} initial={enabled ? { opacity: 0, y: 32 } : false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: false, amount: 0.12 }} transition={{ duration: enabled ? 0.75 : 0, delay, ease: EASE }}>{children}</Component>;
}

function MediaImage({ src, alt, className = '', priority = false, ...props }) {
  const [state, setState] = useState('loading');
  const imgRef = useRef(null);
  useEffect(() => {
    const img = imgRef.current;
    // Cached images can finish before React attaches onLoad.
    setState(img?.complete ? (img.naturalWidth ? 'loaded' : 'error') : 'loading');
  }, [src]);
  return <span className={`media-image ${state} ${className}`}>
    {state === 'error' && <span className="image-fallback"><span className="display">AK.</span><span>Preview not available</span></span>}
    <img ref={imgRef} src={src} alt={alt} loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : 'auto'} width="960" height="600" onLoad={() => setState('loaded')} onError={() => setState('error')} {...props} />
  </span>;
}

function Magnetic({ children, className = '', ...props }) {
  const enabled = useContext(MotionContext);
  const x = useSpring(0, { stiffness: 220, damping: 20 });
  const y = useSpring(0, { stiffness: 220, damping: 20 });
  return <motion.a className={className} style={{ x, y }} onPointerMove={e => {
    if (!enabled || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - r.left - r.width / 2) * 0.12); y.set((e.clientY - r.top - r.height / 2) * 0.2);
  }} onPointerLeave={() => { x.set(0); y.set(0); }} {...props}>{children}</motion.a>;
}

function BuildSwarm({ hidden }) {
  const enabled = useContext(MotionContext);
  const canvasRef = useRef(null);
  const swarm = useRef(null);
  const built = useRef(false);
  // The loader and blueprint rulers only play on a fresh load at the top of the page.
  const [loading, setLoading] = useState(() => enabled && !location.hash && scrollY < 10);
  React.useLayoutEffect(() => {
    if (!enabled) { setLoading(false); return; }
    swarm.current = createSwarm(canvasRef.current, { intro: loading && !built.current, build: !built.current, onLoaded: () => setLoading(false) });
    built.current = true;
    return () => swarm.current.destroy();
  }, [enabled]);
  useEffect(() => { swarm.current?.setHidden(hidden); }, [hidden]);
  return <>
    <AnimatePresence>{loading && <motion.div className="swarm-loader" aria-hidden="true" exit={{ opacity: 0 }} transition={{ duration: 0.45 }}><span className="display">AK</span></motion.div>}</AnimatePresence>
    <canvas ref={canvasRef} className="swarm-canvas" aria-hidden="true"/>
  </>;
}

function Header({ enabled, onToggle }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('home');
  useEffect(() => {
    const observer = new IntersectionObserver(entries => entries.forEach(e => { if (e.isIntersecting) setActive(e.target.id); }), { rootMargin: '-15% 0px -65% 0px' });
    document.querySelectorAll('main > section[id]').forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <header className="site-header">
    <a className="wordmark" href="#home" aria-label="Adarsh, home">ADARSH<span>AK</span></a>
    <nav className="desktop-nav" aria-label="Main navigation">{[['portfolio', 'Work'], ['awards', 'Awards'], ['about', 'About'], ['experience', 'Experience'], ['contact', 'Contact']].map(([id, label]) => <a key={id} href={`#${id}`} className={active === id ? 'active' : ''}>{label}</a>)}</nav>
    <div className="header-actions"><button className="motion-toggle" onClick={onToggle} aria-label={enabled ? 'Pause animations' : 'Enable animations'} aria-pressed={!enabled}>{enabled ? <Pause size={13} /> : <Play size={13} />}<span>Motion {enabled ? 'on' : 'off'}</span></button><a className="header-contact" href="#contact">Let’s talk <ArrowUpRight size={16} /></a><button className="menu-toggle icon-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="mobile-menu" aria-label={open ? 'Close menu' : 'Open menu'}>{open ? <X /> : <Menu />}</button></div>
    <AnimatePresence>{open && <motion.nav id="mobile-menu" className="mobile-menu" aria-label="Mobile navigation" initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }}>{[['home', 'Home'], ['portfolio', 'Work'], ['awards', 'Awards'], ['about', 'About'], ['experience', 'Experience'], ['contact', 'Contact']].map(([id, label], i) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)}><span>0{i + 1}</span>{label}<ArrowUpRight size={18} /></a>)}</motion.nav>}</AnimatePresence>
  </header>;
}

function Hero({ onProject }) {
  const ref = useRef(null);
  const enabled = useContext(MotionContext);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const titleY = useTransform(scrollYProgress, [0, 1], [0, 180]);
  const portraitY = useTransform(scrollYProgress, [0, 1], [0, 85]);
  const portraitScale = useTransform(scrollYProgress, [0, 1], [1, 1.08]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, -55]);
  return <section id="home" className="hero" ref={ref}>
    <div className="hero-top"><span>SOFTWARE DEVELOPER / FULL-STACK<br/><span className="muted">{YEARS}+ YEARS OF EXPERIENCE</span></span><span className="availability"><i />OPEN TO NEW OPPORTUNITIES</span></div>
    <motion.div className="hero-title display" aria-hidden="true" style={enabled ? { y: titleY } : {}} initial={enabled ? { clipPath: 'inset(0 0 100% 0)' } : false} animate={{ clipPath: 'inset(0 0 0% 0)' }} transition={{ duration: 1.4, ease: EASE }}>PORTFOLIO</motion.div>
    <motion.div className="hero-portrait" style={enabled ? { y: portraitY, scale: portraitScale } : {}} initial={enabled ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 1.2, delay: 0.2 }}><img src="./Asset/img/portrait.png" alt="Portrait of Adarsh" width="959" height="1186" fetchPriority="high" /></motion.div>
    <motion.div className="hero-intro" style={enabled ? { y: copyY } : {}} initial={enabled ? { opacity: 0, x: -35 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.9, delay: 0.35, ease: EASE }}>
      <p className="handwriting">Hello, I’m</p><h1 className="display">ADARSH<span>.</span></h1><p className="hero-role">SOFTWARE <br />DEVELOPER</p><p className="hero-description">Clean code. Scalable systems.<br />I turn ideas into fast, reliable products, from the first commit to production.</p>
      <Magnetic href="#portfolio" className="primary-link">View my work <ArrowDown size={17}/></Magnetic>
      <a href={RESUME} download className="resume-link">Download resume <Download size={16}/></a>
      <span className="hero-location"><MapPin size={12} /> PUNE, INDIA</span>
    </motion.div>
    <motion.div className="hero-side" initial={enabled ? { opacity: 0, x: 30 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 1, delay: 0.55, ease: EASE }}>
      <div className="hero-manifesto"><span className="crosshair" aria-hidden="true">✳</span><p>Every commit.<br />A better product.</p></div>
      <div className="hero-stats"><div><span className="display">{YEARS}<span>+</span></span><p>YEARS OF<br/>EXPERIENCE</p></div><div><span className="display">20<span>+</span></span><p>PROJECTS<br/>SHIPPED</p></div><div className="hero-award-stat"><span className="display">6<span>+</span></span><a href="#awards" aria-label="See Adarsh’s awards">AWARDS WON<ArrowUpRight size={12}/></a></div><a href={RESUME} download><Download size={16}/><span>DOWNLOAD CV</span></a></div>
    </motion.div>
    <div className="hero-bottom"><button className="reel-button" onClick={() => onProject(featured[0])}><span className="play-circle"><ArrowUpRight size={13} /></span>FEATURED CASE STUDY<span className="muted">FULL-STACK</span></button><span className="hero-scroll">SCROLL TO DISCOVER <ArrowDown size={13}/></span><span className="edition">SELECTED WORK / 2023–2026</span></div>
  </section>;
}

function ProjectCard({ project, index, onOpen }) {
  const enabled = useContext(MotionContext);
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], [-12, 12]);
  return <motion.article ref={ref} className="project-card" layout initial={enabled ? { opacity: 0, y: 32 } : false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: false, amount: 0.08 }} transition={{ duration: enabled ? 0.6 : 0, delay: (index % 3) * 0.06, ease: EASE }} exit={{ opacity: 0, scale: 0.96 }}>
    <button className="project-open" onClick={() => onOpen(project)} aria-label={`View ${project.title}`}><motion.div className="project-picture" style={enabled ? { y } : {}}><MediaImage src={project.image} alt={project.title}/></motion.div><span className="project-type">{typeLabels[project.category] || 'PROJECT'}</span><span className="project-hover"><ArrowUpRight size={22}/></span><span className="project-frame" aria-hidden="true" /></button>
    <button className="project-caption" onClick={() => onOpen(project)}><span className="project-number display">{String(index + 1).padStart(2, '0')}</span><span><h3>{project.title}</h3><span className="project-category">{project.category}{project.year ? ` / ${project.year}` : ''}</span></span><ArrowUpRight size={20}/></button>
  </motion.article>;
}

function BrandStrip() {
  const enabled = useContext(MotionContext);
  const ref = useRef(null);
  const loopWidth = useRef(0);
  const inView = useInView(ref);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (!ref.current || showAll) return;
    const update = () => { loopWidth.current = ref.current?.querySelector('.brand-set')?.getBoundingClientRect().width || 0; };
    const observer = new ResizeObserver(update);
    observer.observe(ref.current); update();
    return () => observer.disconnect();
  }, [showAll]);
  useAnimationFrame((time, delta) => {
    if (!enabled || paused || interacting || !inView || showAll || !ref.current || !loopWidth.current) return;
    const el = ref.current;
    el.scrollLeft += Math.min(delta, 40) * 0.038;
    if (el.scrollLeft >= loopWidth.current) el.scrollLeft -= loopWidth.current;
  });
  const move = direction => { setPaused(true); ref.current?.scrollBy({ left: direction * ref.current.clientWidth * .7, behavior: enabled ? 'smooth' : 'instant' }); };
  return <Reveal className="brand-section"><div className="brand-heading"><p>TECH I WORK WITH<br/><strong>THE STACK BEHIND THE WORK.</strong></p><div><button className="brand-all" onClick={() => setShowAll(v => !v)} aria-expanded={showAll} aria-controls="brand-collection">{showAll ? 'SHOW AS RAIL' : `VIEW ALL (${brands.length})`}{showAll ? <Minus size={14}/> : <Plus size={14}/>}</button>{!showAll && <><button className="icon-button brand-pause" aria-label={paused ? 'Play logo animation' : 'Pause logo animation'} aria-pressed={paused} onClick={() => setPaused(v => !v)}>{paused ? <Play size={13}/> : <Pause size={13}/>}</button><button className="icon-button" onClick={() => move(-1)} aria-label="Previous logos"><ChevronLeft size={17}/></button><button className="icon-button" onClick={() => move(1)} aria-label="Next logos"><ChevronRight size={17}/></button></>}</div></div><div id="brand-collection" className={showAll ? 'brand-full-grid' : 'brand-viewport'} ref={ref} onPointerEnter={e => { if(e.pointerType==='mouse') setInteracting(true); }} onPointerLeave={() => setInteracting(false)} onPointerDown={() => setPaused(true)} onFocusCapture={() => setInteracting(true)} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setInteracting(false); }} tabIndex={showAll ? undefined : 0} role={showAll ? 'list' : 'region'} aria-label="Technologies I work with, scroll to see them all">
      {showAll ? brands.map(b => <div className="brand-logo" key={b.file} role="listitem"><img src={`./Asset/svg/stack/${b.file}`} alt={b.name} title={b.name} width="150" height="60" loading="lazy"/><span>{b.name}</span></div>) : <div className="brand-rail">{[0,1].map(copy => <div className="brand-set" key={copy} aria-hidden={copy === 1 ? true : undefined}>{brands.map(b => <div className="brand-logo" key={b.file}><img src={`./Asset/svg/stack/${b.file}`} alt={copy ? '' : b.name} title={b.name} width="150" height="60" loading="lazy" draggable="false"/></div>)}</div>)}</div>}
    </div></Reveal>;
}

function Portfolio({ onProject }) {
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(9);
  const results = archive.filter(p => (category === 'All' || p.category === category) && `${p.title} ${p.category} ${p.role} ${p.stack.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  const projects = expanded || category !== 'All' || query ? results.slice(0, limit) : featured;
  return <section id="portfolio" className="portfolio section-wrap">
    <Reveal className="section-heading"><div><span className="eyebrow">01 / SELECTED WORK</span><h2>WORK THAT SHIPS<span className="accent">.</span></h2></div><button className="text-link" onClick={() => { if (expanded) { setExpanded(false); setCategory('All'); setQuery(''); } else { setExpanded(true); setLimit(9); } }}>{expanded ? 'FEATURED WORK' : 'ALL PROJECTS'}<ArrowRight size={21}/></button></Reveal>
    <Reveal className="portfolio-toolbar">
      <div className="filters" role="group" aria-label="Project categories">
        {categories.map(c => <button key={c} className={category === c ? 'selected' : ''} aria-pressed={category === c} onClick={() => { setCategory(c); setExpanded(true); setLimit(9); }}>{c}{c === category && <motion.span className="filter-line" layoutId="filter-line"/>}</button>)}
      </div>
      <label className="search-box"><Search size={15}/><span>Search</span><input aria-label="Search projects" type="search" placeholder="Title, stack or category…" value={query} onChange={e => { setQuery(e.target.value); setExpanded(true); setLimit(9); }}/></label>
    </Reveal>
    <motion.div className="project-grid" layout><AnimatePresence mode="popLayout">{projects.map((p, i) => <ProjectCard key={p.category + p.title} project={p} index={i} onOpen={onProject}/>)}</AnimatePresence></motion.div>
    {projects.length === 0 && <div className="empty-state"><p>No projects match “{query}”.</p><button className="text-link" onClick={() => { setQuery(''); setCategory('All'); }}>Reset search <X size={15}/></button></div>}
    {expanded && results.length > limit && <div className="load-more"><button className="outline-button" onClick={() => setLimit(v => v + 9)}>Show more projects <Plus size={16}/></button><span>{projects.length} of {results.length} projects</span></div>}
    <BrandStrip/>
  </section>;
}

function Awards({onProject}) {
  const [expanded,setExpanded] = useState(false);
  const laurelPath = 'M48 94C8 68 9 30 35 5M22 61C8 60 3 49 3 44c12 0 19 6 19 17zm-5-19C5 35 6 23 8 19c11 5 13 14 9 23zm7-20C15 12 20 3 24 0c7 8 6 16 0 22zM31 79C17 79 8 70 7 64c13-2 22 4 24 15zm-3-18c-5-10-2-19 7-25 5 11 1 20-7 25zm10 24c-6-11-4-20 5-27 6 9 5 20-5 27z';
  const proof = certificates.find(c => c.title.startsWith('Star Performer'));
  return <section id="awards" className={`recognition section-wrap ${expanded ? 'awards-expanded' : ''}`}>
    <Reveal className="recognition-intro">
      <span className="eyebrow">RECOGNITION & AWARDS</span>
      <h2 className="display">THE WORK.<br/><span className="accent">THE RECOGNITION.</span></h2>
      <div className="award-total">
        <svg viewBox="0 0 60 100" aria-hidden="true"><path d={laurelPath} fill="currentColor"/></svg>
        <span className="display">6<span>+</span></span>
        <svg viewBox="0 0 60 100" aria-hidden="true"><g transform="translate(60 0) scale(-1 1)"><path d={laurelPath} fill="currentColor"/></g></svg>
        <span className="award-total-label">AWARDS WON</span>
      </div>
      <p>Products built with care.<br/>Recognition that keeps me shipping better work.</p>
      {proof && <button className="text-link award-proof" onClick={()=>onProject({...proof,type:'image',category:'Award',description:`${proof.title}, ${proof.year}.`})}>VIEW CERTIFICATE<ArrowUpRight size={18}/></button>}
    </Reveal>
    <div className="recognition-list">
      <div className="recognition-list-head"><span>SELECTED RECOGNITION</span><span>2022 – 2026</span></div>
      <ol id="recognition-list">{awards.map((award,i)=><Reveal as="li" className={`recognition-row ${i>2?'additional-award':''}`} key={award.title} delay={i*.045}>
        <span className="award-index">0{i+1}</span>
        <div><h3>{award.title}</h3><p>{award.event}</p></div>
        <span className="award-year display">{award.year}</span>
      </Reveal>)}</ol>
      <button className="award-expand" aria-expanded={expanded} aria-controls="recognition-list" onClick={()=>setExpanded(v=>!v)}>{expanded?'Show fewer awards':'Show more awards'}{expanded?<Minus size={16}/>:<Plus size={16}/>}</button>
    </div>
  </section>;
}
function Breakdown() {
  const ref = useRef(null);
  const enabled = useContext(MotionContext);
  const [manual, setManual] = useState(false);
  const [cut, setCut] = useState(65);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  useMotionValueEvent(scrollYProgress, 'change', v => { if (!manual && enabled) setCut(Math.round(90 - v * 80)); });
  const titleX = useTransform(scrollYProgress, [0, 1], [30, -30]);
  return <section className="breakdown section-wrap" ref={ref} aria-labelledby="breakdown-title"><Reveal className="breakdown-copy"><span className="eyebrow">A LOOK UNDER THE HOOD</span><motion.h2 id="breakdown-title" className="display" style={enabled ? { x: titleX } : {}}>FROM WIREFRAME.<br/><span className="accent">TO PRODUCTION.</span></motion.h2><p>One screen. Many layers.<br/>See how a dashboard goes from a grey-box wireframe to a fast, accessible production UI.</p><span className="breakdown-credit">PULSEBOARD ANALYTICS / 2025<br/>UI · FRONTEND · API INTEGRATION</span></Reveal><Reveal className="comparison"><div className="comparison-stage" style={{'--cut': `${enabled || manual ? cut : 50}%`}}><MediaImage src="./Asset/img/breakdown-wireframe.svg" alt="Analytics dashboard as a grey-box wireframe"/><div className="comparison-final"><MediaImage src="./Asset/img/breakdown-production.svg" alt="Analytics dashboard as the finished production UI"/></div><span className="comparison-label raw-label">WIREFRAME</span><span className="comparison-label final-label">PRODUCTION</span><div className="comparison-divider"><span><ChevronLeft size={14}/><ChevronRight size={14}/></span></div><input aria-label="Compare wireframe and production UI" aria-valuetext={`${cut}% wireframe, ${100-cut}% production`} type="range" min="0" max="100" value={cut} onChange={e => { setManual(true); setCut(Number(e.target.value)); }}/></div><div className="comparison-caption"><span>DRAG TO SEE THE PROCESS</span><span>DRAG / SCROLL</span></div></Reveal></section>;
}
function About() {
  const enabled = useContext(MotionContext);
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 75%', 'end 75%'] });
  return <section id="about" className="about section-wrap" ref={ref}>
    <Reveal className="about-lead"><div><span className="eyebrow">02 / BEHIND THE CODE</span><h2 className="display">NOT JUST CODE.<br/>BUT HOW IT <span className="accent">WORKS.</span></h2></div><p>{profile.summary}</p></Reveal>
    <div className="studio-grid">
      <Reveal className="education-panel"><h3 className="panel-heading">EDUCATION & SKILLS</h3><p className="eyebrow accent">EDUCATION</p>{education.map(e => <div className="education-row" key={e.title}><strong>{e.title}</strong><span>{e.period}</span><p>{e.detail}</p></div>)}<div className="education-row"><strong>Certifications</strong><p>{certificates.map(c => c.title).join(' · ')}</p></div><p className="eyebrow accent skills-heading">TECH TOOLKIT</p><div className="skill-tags">{skills.map(s => <span key={s}>{s}</span>)}</div><div className="software-row">{tools.map(([file, name]) => <img key={file} src={`./Asset/svg/tools/${file}.svg`} alt={name} title={name} loading="lazy" width="28" height="28"/>)}</div></Reveal>
      <div className="process-panel"><Reveal><h3 className="panel-heading">FROM INTERN TO ENGINEER {YEARS}+ YR</h3></Reveal><CareerTimeline/></div>
      <Reveal className="quote-panel"><span className="quote-mark display">“</span><blockquote>From idea<br/>and architecture,<br/><em>to code<br/>that ships.</em></blockquote><span className="handwriting">Adarsh</span><div className="quote-bottom">LET’S BUILD<br/>THE NEXT RELEASE.<span className="quote-symbol" aria-hidden="true">✳</span></div></Reveal>
    </div>
  </section>;
}

/**
 * Career timeline grouped by company: one number per company, a dot per role. A rail runs through
 * every dot; between companies a pulse of light travels up from the earlier company to the later one.
 * Dot positions are measured, so the rail stays attached when rows wrap or an entry is expanded.
 */
function CareerTimeline({ detailed = false }) {
  const enabled = useContext(MotionContext);
  const ref = useRef(null);
  const [rail, setRail] = useState(null);
  const [open, setOpen] = useState(detailed ? CURRENT_ROLE : null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 85%', 'end 55%'] });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // offsetTop/Left ignore transforms, so rows that are still sliding in are measured at rest.
        const points = [...el.querySelectorAll('[data-node]')].map(node => {
          let x = node.offsetWidth / 2, y = node.offsetHeight / 2, n = node;
          while (n && n !== el) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
          return { x, y, company: node.dataset.node === 'company' };
        });
        if (points.length) setRail({ x: points[0].x, top: points[0].y, bottom: points[points.length - 1].y, links: points.filter(p => p.company).map(p => p.y) });
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.querySelectorAll('.career-company').forEach(node => observer.observe(node));
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, []);
  return <div className={`career ${detailed ? 'career--detailed' : ''} ${enabled ? '' : 'career--still'}`} ref={ref}>
    {rail && <div className="career-rail" aria-hidden="true" style={{ left: rail.x, top: rail.top, height: Math.max(0, rail.bottom - rail.top) }}>
      <motion.span className="career-rail-fill" style={{ scaleY: enabled ? scrollYProgress : 1 }}/>
      {rail.links.slice(0, -1).map((y, i) => <span key={i} className="career-link" style={{ top: y - rail.top, height: rail.links[i + 1] - y }}>{enabled && <i/>}</span>)}
    </div>}
    <ol className="career-list">{companies.map(c => <li key={c.company} className={`career-company ${c.current ? 'is-current' : ''}`}>
      <div className="career-head">
        <span className="career-num display">{c.num}</span>
        <span className="career-node" data-node="company"/>
        <div className="career-head-text">{detailed ? <h3>{c.company}</h3> : <h4>{c.company}</h4>}<p>{monthLabel(c.start)} – {monthLabel(c.end)} · {durationLabel(c.months)}</p></div>
        {c.current && <span className="career-live"><i/>NOW</span>}
      </div>
      <ul className="career-roles">{c.roles.map(r => {
        const key = `${c.company}:${r.title}`;
        const isOpen = open === key;
        const id = `role-${key.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
        const head = <><span className="career-dot" data-node="role"/><span className="career-role-text"><strong>{r.title}</strong><span>{monthLabel(r.start)} – {monthLabel(r.end)} · {durationLabel(monthsBetween(r.start, r.end))}{detailed ? ` · ${r.type}` : ''}</span></span></>;
        return <li key={key} className={`career-role ${isOpen ? 'is-open' : ''}`}>
          {detailed ? <>
            <button aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(isOpen ? null : key)}>{head}{isOpen ? <Minus size={16}/> : <Plus size={16}/>}</button>
            <AnimatePresence initial={false}>{isOpen && <motion.div id={id} className="career-role-body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: EASE }}><p>{r.text}</p></motion.div>}</AnimatePresence>
          </> : <div className="career-role-row">{head}</div>}
        </li>;
      })}</ul>
    </li>)}</ol>
  </div>;
}

function Journey({ onProject }) {
  return <section id="experience" className="journey section-wrap">
    <Reveal className="section-heading"><div><span className="eyebrow">03 / EXPERIENCE</span><h2>KEEP SHIPPING. KEEP LEARNING<span className="accent">.</span></h2></div><a className="text-link" href={RESUME} download>RESUME<Download size={16}/></a></Reveal>
    <div className="journey-grid"><div className="experience-list"><CareerTimeline detailed/></div>
    <Reveal className="awards-panel"><p className="eyebrow">CERTIFICATIONS</p><h3 className="display">KEEP LEARNING.<br/><span className="accent">KEEP LEVELLING UP.</span></h3><div className="award-list">{certificates.map((cert, i) => <button key={cert.title} onClick={() => onProject({ ...cert, type: 'image', category: 'Certificate', description: 'Certificate from Adarsh’s archive.' })}><span>{String(i + 1).padStart(2, '0')}</span><span>{cert.title}<small>{cert.period || cert.year}</small></span><ArrowUpRight size={19}/></button>)}</div></Reveal></div>
  </section>;
}

function Contact({ onProject }) {
  const [sent, setSent] = useState(false);
  const send = e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = `Hi Adarsh, I’m ${data.get('name')}.\n\nProject type: ${data.get('type')}\n${data.get('message')}`;
    window.open(`${WHATSAPP}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    setSent(true);
  };
  return <section id="contact" className="contact section-wrap">
    <div className="contact-grid"><Reveal className="contact-intro"><span className="eyebrow">04 / YOUR NEXT PROJECT</span><h2 className="display">LET’S WORK<br/>TOGETHER<span className="accent">.</span></h2><p>Have a product to build or a role to fill?<br/>Let’s make something that ships.</p><Magnetic href={WHATSAPP} target="_blank" rel="noopener noreferrer" className="contact-cta"><span className="round-arrow"><ArrowUpRight size={21}/></span>START A CONVERSATION</Magnetic></Reveal>
    <Reveal className="contact-links" delay={0.1}><a href="mailto:adarshkauthale2032@gmail.com"><Mail/><span><small>EMAIL</small>adarshkauthale2032@gmail.com</span><ArrowUpRight size={16}/></a><a href={contact.linkedin} target="_blank" rel="noopener noreferrer"><Linkedin/><span><small>LINKEDIN</small>Adarsh Kauthale</span><ArrowUpRight size={16}/></a>{contact.naukri && <a href={contact.naukri} target="_blank" rel="noopener noreferrer"><Briefcase/><span><small>NAUKRI</small>Adarsh Kauthale</span><ArrowUpRight size={16}/></a>}<a href="tel:+917385282434"><Phone/><span><small>PHONE / WHATSAPP</small>+91 738-5282-434</span><ArrowUpRight size={16}/></a><div><MapPin/><span><small>BASED IN</small>Pune, India</span></div></Reveal>
    <Reveal className="contact-reel" delay={0.2}><button onClick={() => onProject(featured[0])} aria-label="Open featured case study"><div className="reel-screen"><span className="reel-screen-top">ADARSH AK<span>CASE STUDY / FEATURED</span></span><MediaImage src={featured[0]?.image} alt={featured[0]?.title}/><span className="reel-screen-title display">SHIP IT.<br/><span>MAKE IT SCALE.</span></span><span className="play-circle"><ArrowUpRight size={20}/></span></div><span className="reel-caption">OPEN THE CASE STUDY.</span></button></Reveal></div>
    <Reveal><details className="project-brief"><summary>Tell me about your project <Plus size={19}/></summary><form onSubmit={send}><label>Your name<input name="name" required placeholder="Name or company" autoComplete="name" maxLength="100"/></label><label>Project type<select name="type"><option>Web Application</option><option>Backend / API</option><option>Frontend / UI</option><option>Mobile App</option><option>Full-time Role</option><option>Freelance / Contract</option><option>Something else</option></select></label><label className="brief-message">About the project<textarea name="message" required rows="3" placeholder="Share the idea, requirements and timeline…" maxLength="3000"/></label><button className="solid-button" type="submit">Continue to WhatsApp <ArrowUpRight size={18}/></button><p className="form-note" role="status">{sent ? 'Your message is drafted in WhatsApp. Press Send there to start the conversation.' : 'Your brief opens as a draft message in WhatsApp.'}</p></form></details></Reveal>
  </section>;
}

function ProjectDialog({ project, onClose }) {
  const ref = useRef(null);
  const enabled = useContext(MotionContext);
  useEffect(() => {
    const previous = document.activeElement;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    const listener = e => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const nodes = [...ref.current.querySelectorAll('button, a[href], input, select, textarea')].filter(n => !n.disabled && n.getClientRects().length);
        const first = nodes[0]; const last = nodes.at(-1);
        if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener('keydown', listener);
    return () => { document.body.style.overflow = old; window.removeEventListener('keydown', listener); previous?.focus(); };
  }, [onClose]);
  return <motion.div className="dialog-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <motion.div ref={ref} className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabIndex="-1" initial={enabled ? { y: 45, scale: 0.97 } : false} animate={{ y: 0, scale: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ duration: 0.35, ease: EASE }}>
      <div className="dialog-heading"><span className="eyebrow">{project.category} {project.year && ` / ${project.year}`}</span><button onClick={onClose} className="icon-button" aria-label="Close project"><X/></button></div>
      <div className="dialog-media still"><MediaImage src={project.image} alt={project.title} priority/></div>
      <div className="dialog-description"><div><h2 id="dialog-title">{project.title}</h2>{project.role && <span className="accent">{project.role}</span>}<p>{project.description}</p>{project.stack && <div className="skill-tags dialog-stack">{project.stack.map(s => <span key={s}>{s}</span>)}</div>}</div>{project.link && <a className="outline-button" href={project.link} target="_blank" rel="noopener noreferrer">View live project<ExternalLink size={15}/></a>}</div>
    </motion.div>
  </motion.div>;
}

function App() {
  const reduced = useReducedMotion();
  const [motionOn, setMotionOn] = useState(() => { try { return localStorage.getItem('portfolio-motion') !== 'off'; } catch { return true; } });
  const enabled = motionOn && !reduced;
  const [project, setProject] = useState(null);
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 100, damping: 28, restDelta: 0.001 });
  useEffect(() => { document.documentElement.dataset.motion = enabled ? 'on' : 'off'; }, [enabled]);
  const toggle = () => { setMotionOn(!motionOn); try { localStorage.setItem('portfolio-motion', motionOn ? 'off' : 'on'); } catch {} };
  const close = React.useCallback(() => setProject(null), []);
  useEffect(() => startPageTracking(), []);
  useEffect(() => { if (project?.title) track('project', project.title); }, [project]);
  return <MotionContext.Provider value={enabled}>
    <MotionConfig reducedMotion={enabled ? 'user' : 'always'} transition={{ ease: EASE }}>
      <a className="skip-link" href="#portfolio">Skip to work</a>
      <motion.div className="reading-progress" style={{ scaleX: enabled ? progress : scrollYProgress }}/>
      <Header enabled={enabled} onToggle={toggle}/>
      <main>
        <Hero onProject={setProject}/>
        <Portfolio onProject={setProject}/>
        <Awards onProject={setProject}/>
        <Breakdown/>
        <About/>
        <Journey onProject={setProject}/>
        <Contact onProject={setProject}/>
      </main>
      <footer className="footer">
        <a className="wordmark" href="#home">ADARSH<span>AK</span></a>
        <span>© {new Date().getFullYear()} ADARSH. EVERY COMMIT HAS A PURPOSE.</span>
        <div>
          <a href={contact.linkedin} target="_blank" rel="noopener noreferrer" aria-label="LinkedIn"><Linkedin size={17}/></a>
          {contact.naukri && <a href={contact.naukri} target="_blank" rel="noopener noreferrer" aria-label="Naukri"><Briefcase size={17}/></a>}
          <a href={WHATSAPP} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"><Phone size={17}/></a>
          <a href="#home" aria-label="Back to top"><ArrowUpRight size={18}/></a>
        </div>
      </footer>
      <AnimatePresence>{project && <ProjectDialog key={project.title} project={project} onClose={close}/>}</AnimatePresence>
      <BuildSwarm hidden={!!project}/>
      <ChatLauncher hidden={!!project}/>
    </MotionConfig>
  </MotionContext.Provider>;
}

createRoot(document.getElementById('root')).render(<App/>);
