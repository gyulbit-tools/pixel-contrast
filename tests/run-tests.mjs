import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, measure } from '../pixel-contrast.mjs';
import * as checker from '../pixel-contrast.mjs';

const requireRead = file => readFileSync(path.join(root, file), 'utf8');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let total = 0;

function check(name, run) {
  total++;
  try {
    run();
    passed++;
    console.log('PASS ' + name);
  } catch (error) {
    console.log('FAIL ' + name + ': ' + error.message);
  }
}

const black = [0, 0, 0];
const white = [255, 255, 255];
const rgba = (...colors) => ({ width: colors.length, height: 1, data: colors.flatMap(color => [...color, 255]) });

check('contrast black and white', () => assert.equal(contrast(black, white), 21));

for (const [name, color, expected] of [
  ['red', [255, 0, 0], 3.998477],
  ['green', [0, 255, 0], 1.372190],
  ['blue', [0, 0, 255], 8.592471],
  ['mid-gray', [118, 118, 118], 4.542225],
]) {
  check(name + ' contrast against white', () => assert.ok(Math.abs(contrast(color, white) - expected) < 0.000001));
}

check('no visible ink is unmeasurable', () => {
  assert.throws(() => measure(rgba(black), rgba(black), black), /no verified opaque glyph core/);
});
check('changed pixels without an opaque foreground match are unmeasurable', () => {
  assert.throws(() => measure(rgba([64, 64, 64]), rgba(white), black), /no verified opaque glyph core/);
});
check('mismatched valid images rejected', () => {
  assert.throws(() => measure(rgba(black, black), rgba(white), black), /image dimensions differ/);
});
check('out-of-range and fractional RGBA channels are rejected', () => {
  for (const invalid of [-1, 256, 0.5]) {
    assert.throws(() => measure(rgba(black), rgba([invalid, 255, 255]), black), /invalid RGBA channel/);
  }
});
check('RGBA length must match declared dimensions', () => {
  const a = { ...rgba(black), width: 10, height: 10 };
  const b = { ...rgba(white), width: 10, height: 10 };
  assert.throws(() => measure(a, b, black), /invalid RGBA image dimensions or data length/);
});
check('transparent screenshots cannot supply opaque glyphs or background', () => {
  const transparent = { width: 1, height: 1, data: [0, 0, 0, 0] };
  assert.throws(() => measure(transparent, rgba(white), black), /RGBA images must be opaque/);
  assert.throws(() => measure(rgba(black), transparent, black), /RGBA images must be opaque/);
});
check('only null and undefined omit the probe image', () => {
  const original = rgba(black, black);
  const hidden = rgba(white, black);
  for (const probe of [false, 0, NaN, '', true, {}, rgba(white)]) {
    assert.throws(() => measure(original, hidden, black, 4.5, probe), /probe image dimensions differ/);
  }
  for (const probe of [null, undefined]) {
    assert.equal(measure(original, hidden, black, 4.5, probe).verdict, 'PASS');
  }
  assert.equal(measure(original, hidden, black, 4.5, rgba(black, white)).ratio, 1);
  assert.throws(() => measure(original, hidden, black, 4.5, {
    ...original, data: [0, 0, 0, 255, 0, 0, 0, 254],
  }), /RGBA images must be opaque/);
  assert.throws(() => measure(original, hidden, black, 4.5, rgba(black, [0, 256, 0])), /invalid RGBA channel/);
});
check('threshold uses measured contrast and can be overridden', () => {
  const a = rgba([119, 119, 119]);
  const b = rgba(white);
  const result = measure(a, b, [119, 119, 119]);
  assert.equal(result.verdict, 'FAIL');
  assert.ok(Math.abs(result.ratio - 4.478089) < 0.000001);
  assert.equal(measure(a, b, [119, 119, 119], 3).verdict, 'PASS');
  assert.equal(measure(rgba([118, 118, 118]), b, [118, 118, 118]).verdict, 'PASS');
});
check('measure requires exactly three integer RGB channels', () => {
  for (const foreground of [
    [0, 0, 0, 0], [0, 0], [0, , 0], [-1, 0, 0], [256, 0, 0], [0.5, 0, 0],
    ['0', 0, 0], [NaN, 0, 0], null,
  ]) {
    assert.throws(() => measure(rgba(black), rgba(white), foreground), /foreground.*three integer RGB channels/);
  }
  for (const foreground of [black, new Uint8Array(black), white]) {
    const background = foreground === white ? black : white;
    assert.equal(measure(rgba(foreground), rgba(background), foreground).verdict, 'PASS');
  }
});
check('measure requires a finite numeric threshold from 1 to 21', () => {
  const gray = [238, 238, 238];
  for (const threshold of [-1, 0, 0.999, 21.001, NaN, Infinity, -Infinity, '4.5', null]) {
    assert.throws(() => measure(rgba(gray), rgba(white), gray, threshold), /threshold must be between 1 and 21/);
  }
  for (const threshold of [1, 21, undefined]) {
    assert.equal(measure(rgba(black), rgba(white), black, threshold).verdict, 'PASS');
  }
});
check('the lowest retained contrast uses the measured background', () => {
  const result = measure(rgba(black, black), rgba(white, [34, 34, 34]), black);
  assert.equal(result.verdict, 'FAIL');
  assert.ok(Math.abs(result.ratio - 1.319925) < 0.000001);
  assert.equal(result.samples, 2);
  assert.equal(result.discarded, 0);
});
check('core counts both exact foreground matches and excludes antialiased edges', () => {
  const original = rgba(black, [127, 127, 127], black);
  const hidden = rgba(white, white, white);
  const result = measure(original, hidden, black);
  assert.equal(result.samples, 3);
  assert.equal(result.core, 2);
  assert.equal(measure(rgba(black), rgba(white), black).core, 1);
});

check('minimum sample remains in 20 and 21 samples', () => {
  for (const n of [20, 21]) {
    const a = rgba(...Array(n).fill(black));
    const b = rgba([34,34,34], ...Array(n-1).fill(white));
    const result = measure(a, b, black);
    assert.equal(result.verdict, 'FAIL');
    assert.equal(result.discarded, 0);
    assert.ok(Math.abs(result.ratio - 1.319925) < 0.000001);
  }
});
check('threshold equality and either side use the original ratio', () => {
  const value = contrast([0,133,128], white);
  for (const [threshold, verdict] of [[value, 'PASS'], [value - 0.000001, 'PASS'], [value + 0.000001, 'FAIL']]) {
    assert.equal(measure(rgba([0,133,128]), rgba(white), [0,133,128], threshold).verdict, verdict);
  }
});
check('gray probe detects a partially covered same-color background', () => {
  const gray = [128, 128, 128];
  const probe = checker.probeColor ? checker.probeColor(gray) : gray.map(v => 255-v);
  const blend = probe.map((c, i) => Math.round(c * 0.25 + gray[i] * 0.75));
  const result = measure(rgba(gray, gray), rgba(black, gray), gray, 4.5, rgba(probe, blend));
  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.ratio, 1);
});
check('two probes retain a low-coverage colored glyph sample', () => {
  const blend=(a,b)=>a.map((v,i)=>Math.round(v/255+b[i]*254/255));
  const fg=[220,180,20], bg=[120,100,20];
  const a=rgba(fg,blend(fg,bg)), b=rgba(black,bg);
  const p=checker.mergeProbes(b, rgba(black,blend(black,bg)), rgba(white,blend(white,bg)));
  const result=measure(a,b,fg,4.5,p);
  assert.equal(result.verdict,'FAIL');
  assert.equal(result.samples,2);
  assert.ok(Math.abs(result.ratio-2.9138066943)<1e-9);
});
check('release metadata and MIT license', () => {
  const pkg = JSON.parse(requireRead('package.json'));
  assert.equal(pkg.name, 'pixel-contrast');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.private, true);
  assert.equal(pkg.author, 'gyulbit-tools');
  assert.equal(pkg.repository, 'https://github.com/gyulbit-tools/pixel-contrast');
  assert.equal(pkg.dependencies['playwright-core'], '1.60.0');
  assert.equal(pkg.scripts.test, 'node tests/run-tests.mjs');
  assert.ok(pkg.description && pkg.engines.node);
  assert.match(requireRead('LICENSE'), /Copyright \(c\) 2026 gyulbit-tools/);
});

function cli(file, expectedStatus, browser, playwright, selector = '#sample', threshold) {
  const args = [path.join(root, 'pixel-contrast.mjs'), '--file', file, '--selector', selector, '--browser', browser];
  if (playwright) args.push('--playwright', playwright);
  if (threshold !== undefined) args.push('--threshold', String(threshold));
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.ok(!result.error, 'could not start the CLI');
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  return result;
}

function jsonResult(result, expectedVerdict, expectedRatio, expectedThreshold = 4.5) {
  const value = JSON.parse(result.stdout);
  assert.equal(value.verdict, expectedVerdict);
  assert.equal(value.ratio, expectedRatio);
  assert.equal(value.threshold, expectedThreshold);
  assert.ok(value.samples >= value.core && value.core > 0);
  return value;
}

function withHtml(body, test) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pixel-contrast-'));
  const file = path.join(dir, 'sample.html');
  try {
    writeFileSync(file, '<!doctype html><meta charset="utf-8"><body style="background:white">' + body);
    return test(file);
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  }
}

check('Playwright setup error is actionable', () => {
  const missing = path.join(root, 'missing-playwright', 'index.mjs');
  const result = cli(path.join(root, 'examples', 'pass.html'), 2, 'edge', missing);
  assert.ok(/could not load Playwright Core.*--playwright/.test(result.stderr), 'CLI did not explain how to configure Playwright Core');
});
check('setup errors omit the local module path', () => {
  const missing = path.join(root, 'missing-playwright', 'index.mjs');
  const result = cli(path.join(root, 'examples', 'pass.html'), 2, 'edge', missing);
  assert.ok(!result.stderr.includes(root), 'setup output exposed a local path');
});
if (process.platform === 'win32') check('remote file input is rejected before starting a browser', () => {
  const result = cli('\\\\remote.invalid\\share\\sample.html', 2, 'missing-browser');
  assert.match(result.stderr, /remote file hosts are unsupported/);
  assert.ok(!result.stderr.includes('remote.invalid'));
});
for (const threshold of [0, 21.001, NaN]) {
  check('invalid CLI threshold ' + threshold + ' is rejected before browser startup', () => {
    const file = path.join(root, 'examples', 'pass.html');
    const missing = path.join(root, 'missing-playwright', 'index.mjs');
    const result = cli(file, 2, 'missing-browser', missing, '#sample', threshold);
    assert.match(result.stderr, /threshold must be between 1 and 21/);
  });
}

const browser = process.env.CONTRAST_BROWSER;
const playwright = process.env.CONTRAST_PLAYWRIGHT;
if (!browser) {
  check('browser test setup', () => assert.fail('Set CONTRAST_BROWSER to the installed Edge executable.'));
} else {
  const sampleStyle = 'font:bold 48px Arial;color:black;background:white';
  for (const mode of ['open', 'closed']) {
    const template = '<template shadowrootmode="' + mode + '"><span ' +
      'style="-webkit-text-fill-color:#eee"><slot></slot></span> USD</template>';
    check(mode + ' declarative shadow root on the target is unmeasurable', () => {
      const body = '<div id="sample" style="' + sampleStyle + '">' + template + '100</div>';
      withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /shadow DOM/));
    });
    check(mode + ' declarative shadow root outside the target ancestry is supported', () => {
      const body = '<div>' + template + '100</div><p id="sample" style="' + sampleStyle + '">100 USD</p>';
      withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
    });
  }
  check('a target assigned to a closed shadow slot is unmeasurable', () => {
    const body = '<div><template shadowrootmode="closed"><slot></slot></template>' +
      '<span id="sample" style="' + sampleStyle + '">Hello</span></div>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /shadow DOM/));
  });
  check('text in a disclosure element with a browser-provided slot remains measurable', () => {
    withHtml('<details><summary id="sample" style="' + sampleStyle + '">More</summary>Body</details>', file => {
      jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
    });
    withHtml('<details open><summary>More</summary><p id="sample" style="' + sampleStyle + '">Body</p></details>', file => {
      jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
    });
  });
  check('an inside list marker with a different color is unmeasurable', () => {
    const list = '<ul style="list-style-position:inside"><li id="sample" style="font:16px Arial;color:black">Item</li></ul>';
    withHtml('<style>li::marker{color:#eee}</style>' + list, file => {
      assert.match(cli(file, 2, browser, playwright).stderr, /unsupported list marker color/);
    });
    withHtml(list, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
  });
  check('a list marker color close to the text color is unmeasurable', () => {
    const list = '<ul style="list-style-position:inside"><li id="sample" style="font:bold 48px Arial;color:#767676;background:white">Item</li></ul>';
    withHtml('<style>li::marker{color:#808080}</style>' + list, file => {
      assert.match(cli(file, 2, browser, playwright).stderr, /unsupported list marker color/);
    });
    withHtml('<style>li::marker{color:#767676}</style>' + list, file => {
      assert.equal(JSON.parse(cli(file, 0, browser, playwright).stdout).verdict, 'PASS');
    });
  });
  check('extra text paint on the first letter or line is unmeasurable', () => {
    const page = declaration => '<style>#sample{' + sampleStyle + '}' + declaration + '</style><p id="sample">Hello</p>';
    for (const pseudo of ['::first-letter', '::first-line']) {
      for (const paint of ['text-shadow:0 0 black', '-webkit-text-stroke:1px red', 'text-decoration:underline']) {
        withHtml(page('#sample' + pseudo + '{' + paint + '}'), file => {
          assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/);
        });
      }
    }
    withHtml(page('#sample::first-letter{text-shadow:none;text-decoration:none;background:#fff}'), file => {
      jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
    });
  });
  check('a selector list measures the matched document element, not one in a shadow root', () => {
    const body = '<div style="font:bold 32px/64px Arial;color:black"><div style="float:right;background:white">' +
      '<template shadowrootmode="open"><span id="other">GOOD</span></template></div>' +
      '<div id="sample" style="background:#333">BAD</div></div>';
    withHtml(body, file => jsonResult(cli(file, 1, browser, playwright, '#sample, #other'), 'FAIL', 1.6621));
  });
  check('text emphasis marks on the target or inherited from an ancestor are unmeasurable', () => {
    for (const body of [
      '<p id="sample" style="' + sampleStyle + ';text-emphasis:dot #eee">Hello</p>',
      '<div style="text-emphasis:dot #eee"><p id="sample" style="' + sampleStyle + '">Hello</p></div>',
    ]) withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported text emphasis/));
  });
  check('a background clipped to text on the target or an ancestor is unmeasurable', () => {
    const clipped = 'background:linear-gradient(black,black) text';
    for (const body of [
      '<p id="sample" style="font:bold 48px Arial;color:#222;' + clipped + '">Hello</p>',
      '<div style="' + clipped + '"><p id="sample" style="font:bold 48px Arial;color:#222">Hello</p></div>',
    ]) withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported background clipped to text/));
  });
  check('antialiased borders beside the glyphs do not enter the measurement', () => {
    const body = '<p id="sample" style="margin:3.4px;border:1.5px dashed #c00;border-radius:6px;font:15px Arial;color:black">Dashed</p>';
    withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
  });
  check('a rounded badge and a rule that depends on child elements remain measurable', () => {
    const badge = '<p style="font:16px Arial">x <span id="sample" style="display:inline-block;padding:2px 8px;' +
      'border-radius:8px;background:black;color:white;font:bold 12px Arial">NEW</span></p>';
    withHtml(badge, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
    withHtml('<style>#sample:has(*){background:#ccc}</style><p id="sample" style="font:40px Arial">Hello</p>', file => {
      jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
    });
  });
  check('colored text with slightly fill-dependent glyph coverage remains measurable', () => {
    for (const [color, background] of [['#212121', '#fff'], ['#fc0', '#000']]) {
      const body = '<p id="sample" style="font:bold 22px Georgia;color:' + color + ';background:' + background + '">Quick brown fox 0123</p>';
      withHtml(body, file => assert.equal(JSON.parse(cli(file, 0, browser, playwright).stdout).verdict, 'PASS'));
    }
  });
  if (process.platform === 'win32') {
    const emoji = '\u2705';
    check('default color emoji mixed with text is unmeasurable', () => {
      const body = '<p id="sample" style="' + sampleStyle + '">Done ' + emoji + '</p>';
      withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /single text fill/));
    });
    check('a color font with a custom palette mixed with text is unmeasurable', () => {
      // The Windows Segoe UI Emoji font has separate COLRv0 and COLRv1 palette entries for this glyph.
      const overrides = [10, 56810, 12934, 12008, 17867, 4751, 59552].map(index => index + ' #eee').join(',');
      const style = '@font-face{font-family:Accent;src:local("Segoe UI Emoji");unicode-range:U+2705}' +
        '@font-palette-values --pale{font-family:Accent;base-palette:0;override-colors:' + overrides + '}' +
        '#sample{font:48px Accent,Arial;font-palette:--pale;color:black;background:white}';
      const body = '<style>' + style + '</style><p id="sample">Done ' + emoji + '</p>';
      withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /single text fill/));
      withHtml(body.replace(' ' + emoji, ''), file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
    });
    check('Korean and English remain measurable with emoji elsewhere', () => {
      const body = '<p>' + emoji + '</p><p id="sample" style="' + sampleStyle + '">\ud55c\uae00 and English</p>';
      withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
    });
  }
  check('ancestor underline painted on the target is unmeasurable', () => {
    const body = '<p style="text-decoration:underline;' + sampleStyle + '"><span id="sample">Hello</span></p>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported text decoration/));
  });
  check('ancestor underline does not propagate into an inline-block', () => {
    const body = '<p style="text-decoration:underline;' + sampleStyle + '">' +
      'Outside <span id="sample" style="display:inline-block">Hello</span></p>';
    withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
  });
  for (const scheme of ['http', 'https']) {
    check('blocked ' + scheme + ' background is unmeasurable', () => {
      withHtml('<p id="sample" style="font:bold 64px Arial;color:black;background:white">Hello</p>', file => {
        jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
      });
      const body = '<p id="sample" style="font:bold 64px Arial;color:black;background:white url(' +
        scheme + '://example.invalid/dark.png)">Hello</p>';
      withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /render resource.*blocked/i));
    });
  }
  for (const [property, value] of [['translate', '1px'], ['rotate', '2deg'], ['scale', '1.1'], ['transform', 'translateX(1px)']]) {
    for (const onAncestor of [false, true]) {
      const where = onAncestor ? 'ancestor' : 'target';
      check('non-identity ' + property + ' on ' + where + ' is unmeasurable', () => {
        const sample = '<p id="sample" style="margin:40px;width:300px;font:bold 64px Arial';
        const body = onAncestor
          ? '<div style="' + property + ':' + value + '">' + sample + '">Hello</p></div>'
          : sample + ';' + property + ':' + value + '">Hello</p>';
        withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported compositing or clipping/));
      });
    }
  }
  check('explicit identity transforms remain measurable', () => {
    const body = '<div style="translate:0%;rotate:x 0deg;scale:100%"><p id="sample" ' +
      'style="font:bold 64px Arial;transform:translateX(0px);translate:0px 0% 0px;rotate:360deg;scale:1 1 1">Hello</p></div>';
    withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
  });
  for (const pseudo of ['::first-letter', '::first-line']) {
    const style = '#sample{color:black;background:white;font:bold 64px Arial}';
    const rule = '#sample' + pseudo;
    for (const [name, declaration] of [
      ['color', 'color:#eee'],
      ['text fill', '-webkit-text-fill-color:#eee'],
    ]) {
      check(pseudo + ' with different ' + name + ' is unmeasurable', () => {
        const sample = pseudo === '::first-line' && name === 'color'
          ? '<p id="sample" style="width:210px">Hello Hello</p>'
          : '<p id="sample">Hello</p>';
        withHtml('<style>' + style + rule + '{' + declaration + '}</style>' + sample, file => {
          assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/);
        });
      });
    }
  }
  check('ancestor first-line color is unmeasurable', () => {
    const body = '<style>div::first-line{color:#eee}</style><div><p id="sample" style="font:bold 64px Arial">Hello</p></div>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/));
  });
  check('explicit first-letter and first-line fill remains unsupported even when it matches the foreground', () => {
    const body = '<style>#sample{font:bold 64px Arial;color:black}#sample::first-letter,#sample::first-line' +
      '{-webkit-text-fill-color:black}</style><p id="sample">Hello</p>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/));
  });
  check('first-letter fill activated by the probe style is unmeasurable', () => {
    const body = '<style>#sample{font:bold 64px Arial}#sample[style]::first-letter' +
      '{-webkit-text-fill-color:black}</style><p id="sample">Hello</p>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/));
  });
  check('first-letter all shorthand is unmeasurable', () => {
    const body = '<style>#sample{font:bold 64px Arial}#sample::first-letter{all:initial}</style><p id="sample">Hello</p>';
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element text paint/));
  });
  check('first-letter layout without a separate text color remains measurable', () => {
    const body = '<style>#sample{font:bold 64px Arial}#sample::first-letter' +
      '{font-weight:normal}</style><p id="sample">Hello</p>';
    withHtml(body, file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21));
  });
  check('target pseudo content has an explicit unsupported diagnostic', () => {
    withHtml('<style>#sample::after{content:""}</style><p id="sample" style="font:32px Arial">Text</p>', file => {
      assert.match(cli(file, 2, browser, playwright).stderr, /unsupported target pseudo-element/);
    });
  });
  for (const [asset, body] of [
      ['broken.png', '<p id="sample" style="font:32px Arial;background:white url(broken.png)">Text</p>'],
      ['broken.woff2', '<style>@font-face{font-family:Broken;src:url(broken.woff2)}#sample{font-family:Broken}</style><p id="sample">Text</p>'],
      ['unrelated.png', '<img src="unrelated.png"><p id="sample">Text</p>'],
    ]) check('damaged local ' + asset + ' is unmeasurable', () => withHtml(body, file => {
      const target = path.join(path.dirname(file), asset);
      try {
        writeFileSync(target, 'not a valid image or font');
        assert.match(cli(file, 2, browser, playwright).stderr, /resource.*failed/i);
      } finally { if (existsSync(target)) unlinkSync(target); }
    }));
  if (process.platform === 'win32' && process.env.WINDIR) {
    const systemFont = path.join(process.env.WINDIR, 'Fonts', 'arial.ttf');
    if (existsSync(systemFont)) check('valid local font remains measurable', () => {
      withHtml('<style>@font-face{font-family:Valid;src:url(valid.ttf)}#sample{font-family:Valid}</style><p id="sample">Text</p>', file => {
        const font = path.join(path.dirname(file), 'valid.ttf');
        try {
          writeFileSync(font, readFileSync(systemFont));
          jsonResult(cli(file, 0, browser, playwright), 'PASS', 21);
        } finally { if (existsSync(font)) unlinkSync(font); }
      });
    });
  }
  check('gray glyphs on gray and black backgrounds exercise the CLI probe', () => {
    withHtml('<div id="sample" style="font:bold 64px Arial;color:#808080;background:linear-gradient(to right,#808080 50%,black 50%);width:400px">HHHHHH</div>', file => {
      const result = JSON.parse(cli(file, 1, browser, playwright).stdout);
      assert.equal(result.ratio, 1);
    });
  });
  check('CLI captures both black and white probes', () => {
    const body = `<p id="sample" style="font:32px Arial;color:black">Visible text</p><div id="witness" style="display:none;color:black"></div>
      <script>
      const set=CSSStyleDeclaration.prototype.setProperty, seen=new Set();
      CSSStyleDeclaration.prototype.setProperty=function(name,value,priority) {
        const result=set.call(this,name,value,priority);
        if(name==='-webkit-text-fill-color' && (value==='rgb(0,0,0)' || value==='rgb(255,255,255)')) {
          seen.add(value);
          if(seen.size===2) set.call(document.querySelector('#witness').style,'color','red');
        }
        return result;
      };
      </script>`;
    withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /render styles changed/));
  });
  check('style selector changing background is unmeasurable', () => {
    withHtml('<style>#sample{color:black;background:black;font:32px Arial}#sample[style]{background:white}</style><p id="sample">Invisible text</p>', file => {
      assert.match(cli(file, 2, browser, playwright).stderr, /changed|unstable/i);
    });
  });
  check('originally selected element remains selected', () => {
    withHtml('<p id="sample">Visible text</p>', file => {
      jsonResult(cli(file, 0, browser, playwright, '#sample:not([style])'), 'PASS', 21);
    });
  });
  check('same-color glyphs on mixed backgrounds are included', () => {
    const body = '<div id="sample" style="font:bold 64px Arial;color:black;background:linear-gradient(to right,black 50%,white 50%);width:400px">HHHHHH</div>';
    withHtml(body, file => { const result = cli(file, 1, browser, playwright); assert.equal(JSON.parse(result.stdout).ratio, 1); });
    withHtml(body.replace('black 50%', '#010101 50%'), file => {
      const result = JSON.parse(cli(file, 1, browser, playwright).stdout);
      assert.ok(result.ratio > 1 && result.ratio < 1.01);
    });
  });
  check('low contrast decimal point remains in the measurement', () => {
    withHtml('<p id="sample" style="margin:0;font:20px Arial;color:black;width:100px;background:linear-gradient(to right,white 0px,white 33px,#333 33px,#333 40px,white 40px)">100.00</p>', file => {
      const result = JSON.parse(cli(file, 1, browser, playwright).stdout);
      assert.ok(result.ratio < 4.5);
      assert.equal(result.discarded, 0);
    });
  });
  check('loaded local background image is measured', () => {
    withHtml('<p id="sample" style="font:32px Arial;color:black;background:white url(background.svg)">Text</p>', file => {
      const asset = path.join(path.dirname(file), 'background.svg');
      try {
        writeFileSync(asset, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#222"/></svg>');
        const result = JSON.parse(cli(file, 1, browser, playwright).stdout);
        assert.ok(result.ratio < 4.5);
      } finally { if (existsSync(asset)) unlinkSync(asset); }
    });
  });
  check('failed local render resources are unmeasurable', () => {
    for (const body of [
      '<p id="sample" style="font:32px Arial;color:black;background:white url(missing-image.png)">Text</p>',
      '<img src="missing-image.png"><p id="sample" style="font:32px Arial;color:black">Text</p>',
      '<link rel="stylesheet" href="missing-style.css"><p id="sample">Text</p>',
      '<style>@font-face{font-family:Absent;src:url(missing-font.woff2)}#sample{font-family:Absent}</style><p id="sample">Text</p>',
    ]) withHtml(body, file => assert.match(cli(file, 2, browser, playwright).stderr, /resource.*failed/i));
  });
  check('threshold rounding preserves the JSON verdict', () => {
    withHtml('<p id="sample" style="font:40px Arial;color:#008580">Text</p>', file => {
      const result = JSON.parse(cli(file, 1, browser, playwright).stdout);
      assert.ok(result.ratio < result.threshold);
    });
  });
  check('real browser passing example', () => {
    jsonResult(cli(path.join(root, 'examples', 'pass.html'), 0, browser, playwright), 'PASS', 18.8831);
  });
  check('real browser failing example', () => {
    jsonResult(cli(path.join(root, 'examples', 'fail.html'), 1, browser, playwright), 'FAIL', 2.3231);
  });
  check('CLI threshold override changes the failing example verdict', () => {
    const file = path.join(root, 'examples', 'fail.html');
    jsonResult(cli(file, 0, browser, playwright, '#sample', 2), 'PASS', 2.3231, 2);
  });
  check('currentColor background does not create false glyph pixels', () => {
    withHtml('<p id="sample" style="color:black;background:currentColor;font:32px Arial">Invisible text</p>', file => {
      assert.match(cli(file, 2, browser, playwright).stderr, /no verified opaque glyph core/);
    });
  });
  check('currentColor border contributes no glyph pixels', () => {
    const measureBorder = color => withHtml(
      '<p id="sample" style="color:black;border:3px solid ' + color + ';padding:2px;font:32px Arial">Visible text</p>',
      file => jsonResult(cli(file, 0, browser, playwright), 'PASS', 21),
    );
    assert.deepEqual(measureBorder('currentColor'), measureBorder('transparent'));
  });
  check('glyph antialiasing over the border is measured', () => {
    withHtml('<p id="sample" style="color:black;border:3px solid currentColor;font:32px Arial">Visible text</p>', file => {
      assert.equal(JSON.parse(cli(file, 1, browser, playwright).stdout).ratio, 1);
    });
  });
  check('an unsupported opaque CSS color is distinguished from transparency', () => {
    withHtml('<p id="sample" style="color:color(srgb 0 0 0)">Text on white</p>', file => {
      assert.match(cli(file, 2, browser, playwright).stderr.split(/\r?\n/, 1)[0], /unsupported foreground color format/);
    });
    for (const color of ['rgb(0 0 0 / 0.5)', 'oklch(0% 0 0 / 0.5)']) {
      withHtml('<p id="sample" style="color:' + color + '">Text on white</p>', file => {
        assert.match(cli(file, 2, browser, playwright).stderr.split(/\r?\n/, 1)[0], /foreground must be opaque/);
      });
    }
  });
  check('navigation errors omit the local page path', () => {
    const missing = path.join(root, 'examples', 'missing.html');
    const result = cli(missing, 2, browser, playwright);
    assert.match(result.stderr, /ERR_FILE_NOT_FOUND/);
    assert.ok(!result.stderr.includes('missing.html'), 'navigation output exposed a local path');
  });
}

console.log('TESTS pass=' + passed + ' total=' + total + ' exit=' + (passed === total ? 0 : 1));
process.exitCode = passed === total ? 0 : 1;

