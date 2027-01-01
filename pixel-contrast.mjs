import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const linear = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const luminance = c => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
const isByte = value => Number.isInteger(value) && value >= 0 && value <= 255;
function validateThreshold(threshold) {
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 21) throw Error('threshold must be between 1 and 21');
}
export const probeColor = foreground => foreground.reduce((sum, value) => sum + value, 0) >= 382.5 ? [0,0,0] : [255,255,255];
export function mergeProbes(background, first, second) {
  if ([first, second].some(p => p.width !== background.width || p.height !== background.height || p.data.length !== background.data.length)) throw Error('probe image dimensions differ');
  const data = Uint8Array.from(first.data);
  for (let i = 0; i < data.length; i += 4) {
    if ([0,1,2].every(j => data[i+j] === background.data[i+j])) {
      for (let j = 0; j < 4; j++) data[i+j] = second.data[i+j];
    }
  }
  return {width:background.width, height:background.height, data};
}
export function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// Sample the painted background under glyph pixels. Require opaque RGBA images and a fully painted visible foreground pixel.
export function measure(a, b, foreground, threshold = 4.5, probe = null) {
  if (foreground?.length !== 3 || !isByte(foreground[0]) || !isByte(foreground[1]) || !isByte(foreground[2])) {
    throw Error('foreground must have three integer RGB channels between 0 and 255');
  }
  validateThreshold(threshold);
  if (a.width !== b.width || a.height !== b.height || a.data?.length !== b.data?.length) throw Error('image dimensions differ');
  const expectedLength = a.width * a.height * 4;
  if (!Number.isSafeInteger(a.width) || a.width < 1 ||
      !Number.isSafeInteger(a.height) || a.height < 1 ||
      !Number.isSafeInteger(expectedLength) || a.data?.length !== expectedLength) {
    throw Error('invalid RGBA image dimensions or data length');
  }
  const hasProbe = probe !== null && probe !== undefined;
  if (hasProbe && (probe.width !== a.width || probe.height !== a.height || probe.data?.length !== expectedLength)) throw Error('probe image dimensions differ');
  const ratios = []; let core = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (hasProbe && probe.data[i+3] !== 255) throw Error('RGBA images must be opaque');
    if (a.data[i+3] !== 255 || b.data[i+3] !== 255) throw Error('RGBA images must be opaque');
    for (let channel = i; channel < i + 3; channel++) {
      if (!isByte(a.data[channel]) || !isByte(b.data[channel]) || (hasProbe && !isByte(probe.data[channel]))) throw Error('invalid RGBA channel');
    }
    const changed = [0,1,2].some(j => a.data[i+j] !== b.data[i+j]);
    const probed = hasProbe && [0,1,2].some(j => probe.data[i+j] !== b.data[i+j]);
    if (!changed && !probed) continue;
    const ink = [a.data[i], a.data[i+1], a.data[i+2]];
    if (changed && ink.every((v,j) => v === foreground[j])) core++;
    ratios.push(contrast(foreground, [b.data[i], b.data[i+1], b.data[i+2]]));
  }
  if (!ratios.length || !core) throw Error('no verified opaque glyph core; measurement unavailable');
  ratios.sort((x,y) => x-y);
  const discard = 0;
  const ratio = ratios[0];
  return { verdict: ratio >= threshold ? 'PASS' : 'FAIL', ratio, samples: ratios.length, core, discarded: discard };
}

async function loadPlaywright(entry) {
  try {
    const modulePath = entry ? path.resolve(entry) : null;
    const { chromium } = modulePath
      ? await import(pathToFileURL(modulePath).href)
      : await import('playwright-core');
    const req = createRequire(modulePath ?? import.meta.url);
    const { PNG } = req('playwright-core/lib/utilsBundle');
    if (!chromium?.launch || !PNG?.sync?.read) throw Error('incompatible module');
    return { chromium, PNG };
  } catch {
    throw Error('could not load Playwright Core and its PNG decoder; run npm install or check --playwright');
  }
}

async function checkTextPaint(cdp, rootId, selectors) {
  // Chromium's computed pseudo styles can omit declarations that affect first-letter or first-line paint.
  const pseudos = ['first-letter', 'first-line'];
  const paintProperties = ['color', '-webkit-text-fill-color', 'all'];
  // These paint outside the text fill unless they are reset, so they would stay in the transparent-fill image.
  const extraPaintProperties = ['text-shadow', '-webkit-text-stroke', '-webkit-text-stroke-width', 'text-emphasis', 'text-emphasis-style',
    '-webkit-text-emphasis', '-webkit-text-emphasis-style', 'text-decoration', 'text-decoration-line'];
  const paintsText = ({ name, value }) => paintProperties.includes(name) ||
    extraPaintProperties.includes(name) && !/^(?:none|initial|0(?:px)?)$/.test(value.trim()) ||
    /^(?:-webkit-)?background(?:-clip)?$/.test(name) && /(?:^|[\s,])text(?:$|[\s,])/.test(value);
  for (const selector of selectors) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: rootId, selector });
    if (!nodeId) throw Error('target ancestry changed during text fill capture');
    // CDP also reports closed roots. A slotted element's parent hosts the root, so checking each ancestor covers slots.
    // Browser-provided roots, such as the one in details, are allowed.
    const { node: { shadowRoots = [] } } = await cdp.send('DOM.describeNode', { nodeId, depth: 0, pierce: true });
    if (shadowRoots.some(root => root.shadowRootType !== 'user-agent')) {
      throw Error('unsupported target or ancestor shadow DOM');
    }
    const { pseudoElements = [] } = await cdp.send('CSS.getMatchedStylesForNode', { nodeId });
    if (pseudoElements.some(({ pseudoType, matches }) => pseudos.includes(pseudoType) &&
        matches.some(({ rule }) => rule.style.cssProperties.some(property =>
          !property.disabled && property.parsedOk !== false && paintsText(property))))) {
      throw Error('unsupported target pseudo-element text paint');
    }
  }
}

function checkInk(original, background, [black, white], foreground) {
  // Source-over antialiasing keeps each channel between the background and the fill.
  const roundingAllowance = 1;
  // Glyph coverage varies slightly with the fill color. Differences reached 7 on Windows, so allow about twice that.
  const coverageAllowance = 16;
  for (let i = 0; i < background.data.length; i += 4) {
    // Pure black and pure white under the two probes mean the glyph covers the pixel, so it must show the foreground.
    const covered = [0,1,2].every(j => black.data[i+j] === 0 && white.data[i+j] === 255);
    for (let channel = 0; channel < 3; channel++) {
      const offset = i + channel;
      const bg = background.data[offset], fg = foreground[channel];
      const ink = original.data[offset];
      if (black.data[offset] > bg + roundingAllowance || white.data[offset] < bg - roundingAllowance ||
          ink < Math.min(bg, fg) - roundingAllowance || ink > Math.max(bg, fg) + roundingAllowance ||
          (covered && Math.abs(ink - fg) > coverageAllowance)) {
        throw Error('pixel colors are inconsistent with a single text fill');
      }
    }
  }
}

const isLocalFileUrl = url => url.protocol === 'file:' && !url.hostname;

async function run() {
  const args = process.argv.slice(2), opts = {};
  for (let i=0; i<args.length; i+=2) {
    if (!['--file','--selector','--browser','--playwright','--threshold'].includes(args[i]) || !args[i+1] || opts[args[i]]) throw Error('invalid arguments');
    opts[args[i]] = args[i+1];
  }
  if (!opts['--file'] || !opts['--selector'] || !opts['--browser']) throw Error('required: --file --selector --browser');
  const threshold = Number(opts['--threshold'] ?? 4.5);
  validateThreshold(threshold);
  const inputUrl = pathToFileURL(path.resolve(opts['--file']));
  if (!isLocalFileUrl(inputUrl)) throw Error('remote file hosts are unsupported');
  const { chromium, PNG } = await loadPlaywright(opts['--playwright']);
  // Partial raster repaints only the changed area and can alter antialiased edges of unrelated paint along its border.
  const browser = await chromium.launch({ executablePath: path.resolve(opts['--browser']), headless:true, args:['--force-color-profile=srgb','--disable-gpu-rasterization','--disable-partial-raster'] });
  try {
    const context = await browser.newContext({viewport:{width:800,height:600},deviceScaleFactor:1, serviceWorkers:'block'});
    const page = await context.newPage();
    let resourceError;
    const checkResources = () => {
      if (resourceError) throw Error('render resource ' + resourceError);
    };
    const imageUrls = new Set();
    page.on('requestfinished', request => {
      if (request.url().startsWith('file:') && request.resourceType() === 'image') imageUrls.add(request.url());
    });
    page.on('requestfailed', request => {
      if (request.url().startsWith('file:') && ['image', 'font', 'stylesheet'].includes(request.resourceType())) {
        resourceError ??= 'failed to decode or load';
      }
    });
    await context.route('**/*', route => {
      if (isLocalFileUrl(new URL(route.request().url()))) return route.continue();
      resourceError ??= 'was blocked because its URL is outside the local file policy';
      return route.abort();
    });
    await page.goto(inputUrl.href, {waitUntil:'load'});
    await page.evaluate(() => document.fonts.ready);
    const decoded = await page.evaluate(async urls => {
      const images = await Promise.all(urls.map(async url => {
        const image = new Image();
        image.src = url;
        try { await image.decode(); return true; } catch { return false; }
      }));
      return images.every(Boolean) && Array.from(document.fonts).every(font => font.status !== 'error');
    }, Array.from(imageUrls));
    if (!decoded) resourceError ??= 'failed to decode or load';
    checkResources();
    const info = await page.evaluate(selector => {
      const els = document.querySelectorAll(selector);
      if (els.length !== 1) throw Error('selector must match exactly one element');
      const e=els[0], s=getComputedStyle(e), r=e.getBoundingClientRect();
      if (e.children.length || !e.textContent.trim() || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || r.width <= 0 || r.height <= 0) throw Error('target must be a visible text-only element inside viewport');
      if (['::before','::after'].some(p => !['none','normal'].includes(getComputedStyle(e,p).content))) throw Error('unsupported target pseudo-element');
      const childPositions = [];
      for (let p=e; p; p=p.parentElement) {
        const x=getComputedStyle(p);
        const translated = x.translate !== 'none' && x.translate.split(' ').some(value => value !== '0px' && value !== '0%');
        const rotated = x.rotate !== 'none' && Number(x.rotate.split(' ').at(-1).replace(/deg$/, '')) % 360 !== 0;
        const scaled = x.scale !== 'none' && x.scale.split(' ').some(value => value !== '1');
        const transformed = x.transform !== 'none' && !new DOMMatrixReadOnly(x.transform).isIdentity;
        if (+x.opacity !== 1 || transformed || translated || rotated || scaled || x.filter !== 'none' || x.mixBlendMode !== 'normal' || x.clipPath !== 'none' || x.maskImage !== 'none') throw Error('unsupported compositing or clipping');
        // With a transparent fill, a background clipped to text would show through the glyph shapes.
        if (x.backgroundClip.split(/[\s,]+/).includes('text')) throw Error('unsupported background clipped to text');
        if (p.parentElement) childPositions.unshift(Array.prototype.indexOf.call(p.parentElement.children, p) + 1);
      }
      const decorations = s.getPropertyValue('-webkit-text-decorations-in-effect');
      if (s.textDecorationLine !== 'none' || (decorations && decorations !== 'none')) throw Error('unsupported text decoration');
      if (s.textEmphasisStyle !== 'none') throw Error('unsupported text emphasis marks');
      if (s.textShadow !== 'none' || parseFloat(s.webkitTextStrokeWidth) !== 0 || s.webkitTextFillColor !== s.color) throw Error('unsupported text paint');
      // The marker follows the text fill, so its own color must be checked before the probes hide a close match.
      if (s.display.split(' ').includes('list-item') && getComputedStyle(e, '::marker').color !== s.color) throw Error('unsupported list marker color');
      const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(s.color);
      if (!match) {
        if (s.color.startsWith('rgba(') || s.color.includes('/')) throw Error('foreground must be opaque');
        throw Error('unsupported foreground color format; use an opaque hex or rgb() color');
      }
      if (document.getAnimations().some(x=>x.playState==='running' || x.pending)) throw Error('running animation');
      return { foreground:match.slice(1).map(Number), rect:[r.left,r.top,r.right,r.bottom], childPositions };
    }, opts['--selector']);
    // Playwright's own selector engine also searches open shadow roots, so resolve the element with the DOM query checked above.
    const target = await page.evaluateHandle(selector => document.querySelector(selector), opts['--selector']);
    const cdp = await context.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const selectors = [':root'];
    for (const index of info.childPositions) selectors.push(selectors.at(-1) + ' > :nth-child(' + index + ')');
    const checkTargetPaint = () => checkTextPaint(cdp, root.nodeId, selectors);
    await checkTargetPaint();
    const styles = () => page.evaluate(target => Array.from(document.querySelectorAll('*'), e => {
      const rect = e.getBoundingClientRect();
      const snapshots = [null, '::before', '::after'].map(pseudo => {
        const style = getComputedStyle(e, pseudo);
        const absent = pseudo && (style.content === 'none' || style.content === 'normal');
        return Array.from(style, name => name === '-webkit-text-fill-color' && (e === target && !pseudo || absent) ? null : style.getPropertyValue(name));
      });
      return [rect.x, rect.y, rect.width, rect.height, snapshots];
    }), target);
    const originalStyles = JSON.stringify(await styles());
    const checkStyles = async () => {
      await checkTargetPaint();
      if (JSON.stringify(await styles()) !== originalStyles) throw Error('render styles changed during text fill capture');
    };
    const shot = () => page.screenshot({type:'png',caret:'hide'});
    const a = await shot(), a2 = await shot();
    checkResources();
    if (!a.equals(a2)) throw Error('visible render unstable');
    await target.evaluate(e => {
      // Preserve color so backgrounds and borders that use currentColor stay painted.
      e.style.setProperty('-webkit-text-fill-color','transparent','important');
    });
    await checkStyles();
    const b = await shot(), b2 = await shot();
    if (!b.equals(b2)) throw Error('hidden render unstable');
    const probes = [];
    for (const color of [[0,0,0],[255,255,255]]) {
      await target.evaluate((e, color) => e.style.setProperty('-webkit-text-fill-color', 'rgb(' + color.join(',') + ')', 'important'), color);
      await checkStyles();
      const p = await shot(), p2 = await shot();
      if (!p.equals(p2)) throw Error('probe render unstable');
      probes.push(PNG.sync.read(p));
    }
    checkResources();
    const A=PNG.sync.read(a), B=PNG.sync.read(b), P=mergeProbes(B, ...probes);
    const [l,t,r,d]=info.rect;
    for(let i=0;i<A.data.length;i+=4) {
      const px=i/4, x=px%A.width, y=Math.floor(px/A.width);
      if ((x<Math.floor(l)-1 || x>=Math.ceil(r)+1 || y<Math.floor(t)-1 || y>=Math.ceil(d)+1) &&
          (A.data.slice(i,i+4).some((v,j)=>v!==B.data[i+j]) || probes.some(p => p.data.slice(i,i+4).some((v,j)=>v!==B.data[i+j])))) throw Error('render changed outside target');
    }
    const result=measure(A,B,info.foreground,threshold,P);
    checkInk(A, B, probes, info.foreground);
    const rounded=Number(result.ratio.toFixed(4));
    const displayed=(rounded >= threshold) === (result.ratio >= threshold) ? rounded : result.ratio;
    console.log(JSON.stringify({...result,ratio:displayed,threshold}));
    process.exitCode=result.verdict==='PASS'?0:1;
  } finally { await browser.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch(error => {
    const headline = error.message.split(/\r?\n/, 1)[0];
    const message = headline.replace(/(?:\bfile:\/\/|\b[A-Z]:[\\/]|\\\\|(?:^|(?<=[\s("'=]))\/(?=[^\s/])).*/i, '[local path omitted]');
    console.error('UNMEASURABLE: ' + message);
    process.exitCode = 2;
  });
}
