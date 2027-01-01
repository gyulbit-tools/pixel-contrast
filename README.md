# pixel-contrast

[한국어 안내](#빠른-시작)

An experimental contrast checker for one text-only element in a local HTML page. It samples the rendered background under observed glyph pixels and compares it with the computed text color.

## Quick start

Use only static, trusted HTML. Supply trusted installation paths for `--playwright` and `--browser`. The CLI imports the module and launches the executable, so either path can execute code.

The supported setup uses the Node.js version declared in `package.json` (24.18.0), Playwright Core 1.60.0, and an installed Microsoft Edge compatible with that version of Playwright. Run `npm install` in this directory to install the pinned dependency. The checker uses Playwright’s internal PNG decoder, whose API may change. The browser can create temporary files.

Verified with Windows 11 Home on Arm64 (build 26300), Node.js 24.18.0, Playwright Core 1.60.0, and Microsoft Edge 159.0.4402.72 and 159.0.4402.78. Other OS and Edge versions are unverified.

```sh
npm install
node pixel-contrast.mjs --file examples/pass.html --selector "#sample" --browser /path/to/edge
node pixel-contrast.mjs --file examples/fail.html --selector "#sample" --browser /path/to/edge
```

On Windows, set the Edge path in PowerShell. Adjust it if Edge is installed elsewhere.

```powershell
$edge = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
node pixel-contrast.mjs --file examples/pass.html --selector "#sample" --browser "$edge"
node pixel-contrast.mjs --file examples/fail.html --selector "#sample" --browser "$edge"
```

Use `--playwright /path/to/playwright-core/index.mjs` to load an existing installation. Set `--threshold` to a finite number from 1 to 21, inclusive. The default is 4.5. Choose a threshold appropriate to the text.

For a completed measurement, the CLI writes one JSON object to stdout.

| Field | Meaning |
| --- | --- |
| `verdict` | `PASS` if the lowest sampled contrast meets the threshold, `FAIL` otherwise |
| `ratio` | Lowest sampled contrast, rounded to four decimal places when rounding preserves the verdict |
| `threshold` | Contrast threshold used for the comparison, which uses the unrounded ratio |
| `samples` | Number of sampled pixels |
| `core` | Number of original pixels whose RGB differs from the background and exactly matches the computed text color. An RGB match alone cannot establish fully opaque glyph coverage. |
| `discarded` | Number of discarded samples, always zero |

Exit codes are 0 for `PASS`, 1 for `FAIL`, and 2 for `UNMEASURABLE` or invalid input. For exit 2, the CLI writes `UNMEASURABLE:` and the first line of the error message to stderr. It replaces the first local path it recognizes and the rest of that line with `[local path omitted]`. Unrecognized path forms can remain.

### Tests

Set `CONTRAST_BROWSER` to the Edge executable and run `node tests/run-tests.mjs` or `npm test`. The tests use the installed Playwright Core dependency by default. Set `CONTRAST_PLAYWRIGHT` to the index module of an existing trusted installation to override it. The passing and failing examples should exit 0 and 1 respectively.

```powershell
$env:CONTRAST_BROWSER = $edge
node tests/run-tests.mjs
```

## Measurement scope and limitations

Each run checks one text-only element (an element with no child elements) in one captured state at an 800 × 600 viewport and device pixel ratio 1. The CLI captures the original, transparent, black, and white text fills. It preserves backgrounds and borders that use `currentColor` and rejects detected changes in computed styles or geometry. It samples positions where the original or either probe differs in RGB from the transparent-fill image. Differences outside the target’s bounding box expanded by one pixel make the run unmeasurable.

Measurement supports glyphs painted with one computed foreground color. The CLI checks whether the original, black, and white fills move RGB channels in the expected direction relative to the transparent-fill image, allowing one channel value for rounding. Pixels that are pure black in the black-fill image and pure white in the white-fill image must also show the computed foreground in the original, within 16 channel values. A mismatch makes the run unmeasurable. Intrinsic colors in emoji or in a font’s default or custom palette can trigger these checks. Emoji outside the target do not trigger these checks on their own.

At each sampled position, the CLI compares the opaque computed text color with the background pixel from the transparent-fill image. It uses this same foreground at antialiased edges. A single noisy pixel can determine the verdict. At least one pixel must qualify for `core`, or the run yields `UNMEASURABLE`.

`PASS` describes the observed samples. Clipping or an overlay can hide part of the text while the remaining samples pass. Translucent sibling overlays can escape detection and covered pixels may still be measured using the computed foreground. Differently colored paint can also escape detection when it matches the background, when it stays the same in every capture (as ranges painted by the CSS Custom Highlight API can), or when it covers no pixel completely and stays within the expected channel ranges. Changes unrelated to glyph paint can affect the minimum if they occur within the target bounds and escape the stability checks. Antialiasing, fonts, browser versions, and platforms can affect the result.

Other elements, scroll positions, viewport sizes, devices, interaction states, and dynamic content require separate review. The checker covers text contrast only and leaves threshold selection to the user. A WCAG conformance determination or accessibility audit requires additional checks.

Page scripts run. Neither `--file` nor `file:` resources are confined to a permitted directory. Playwright routing blocks requests that reach it for non-`file:` URLs and `file:` URLs with a remote host. A remote-host path supplied to `--file`, such as a UNC path, is rejected before the browser starts. A blocked routed request or a failed local image, font, or stylesheet request produces `UNMEASURABLE`, even if the resource is unrelated to the target. The CLI also checks decoding of requested local images and font-face error states. Routing offers limited coverage of browser activity. Use a separate security boundary if isolation is required.

The text color must compute to an opaque integer `rgb()` value. Opaque hex and `rgb()` colors qualify. Computed formats such as `color(srgb ...)`, `color(display-p3 ...)`, and `oklch()` are unsupported. The CLI rejects text shadows, strokes, emphasis marks, decorations painted on the target (including those propagated from an ancestor), and fills that differ from the target’s text color. Links with the default underline are therefore unmeasurable. It rejects detected opacity, non-identity `transform`, `translate`, `rotate`, or `scale`, filters, blend modes, clip paths, masks, and backgrounds clipped to text on the target or its ancestors. An open or closed author shadow root on the target or its ancestors, including one that slots the target, makes the run unmeasurable. Browser-provided shadow roots, such as the one in `details`, are allowed. A list item whose marker color differs from its text color is unmeasurable. So is one whose bullet or number sits outside its box, the default for `li`, because that marker changes with the text fill. Wrap the item’s text in an element such as `span` and select that element. Generated target `::before` or `::after` content and running or pending animations are unsupported. Matched `::first-letter` or `::first-line` declarations for color, text fill, shadows, strokes, emphasis marks, decorations, text-clipped backgrounds, or `all` on the target or its ancestors also make the run unmeasurable. Shadow, stroke, emphasis, and decoration declarations set to `none`, `initial`, or zero are allowed. Detection of other paint interference is limited.

The exported `measure(original, hidden, foreground, threshold, probe)` function expects equally sized, opaque RGBA images with integer channels from 0 to 255 and a foreground with exactly three such RGB channels. The threshold defaults to 4.5 and must be a finite number in the inclusive range 1–21. Omit the fifth argument or pass `undefined` or `null` to sample only RGB differences between the original and transparent-fill images. Any other value must be a valid RGBA probe image.

Report security issues privately through [GitHub Security Advisories for gyulbit-tools/pixel-contrast](https://github.com/gyulbit-tools/pixel-contrast/security/advisories/new).

## 빠른 시작

로컬 HTML에서 텍스트만 든 요소 하나의 대비를 실험적으로 검사하는 도구입니다. 글자가 그려진 것으로 관측된 위치에서 배경 화소를 표본으로 삼아 CSS로 계산된 글자색과 비교합니다.

신뢰할 수 있는 정적 HTML만 사용하세요. `--playwright`와 `--browser`에는 신뢰할 수 있는 설치본의 경로를 지정하세요. CLI는 지정한 모듈을 불러오고 실행 파일을 시작하므로 두 경로 모두 코드를 실행할 수 있습니다.

지원 구성은 `package.json`에 명시한 Node.js 24.18.0, Playwright Core 1.60.0, 해당 Playwright 버전과 호환되는 설치된 Microsoft Edge입니다. 이 디렉터리에서 `npm install`을 실행하면 고정된 의존성이 설치됩니다. 도구가 사용하는 Playwright 내부 PNG 디코더의 API는 바뀔 수 있습니다. 브라우저가 임시 파일을 만들 수 있습니다.

검증 환경은 Windows 11 Home Arm64(빌드 26300), Node.js 24.18.0, Playwright Core 1.60.0, Microsoft Edge 159.0.4402.72와 159.0.4402.78입니다. 그 밖의 운영체제와 Edge 버전은 검증 범위 밖입니다.

```sh
npm install
node pixel-contrast.mjs --file examples/pass.html --selector "#sample" --browser /path/to/edge
node pixel-contrast.mjs --file examples/fail.html --selector "#sample" --browser /path/to/edge
```

Windows에서는 PowerShell에서 Edge 경로를 지정합니다. 설치 위치가 다르면 경로를 바꾸세요.

```powershell
$edge = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
node pixel-contrast.mjs --file examples/pass.html --selector "#sample" --browser "$edge"
node pixel-contrast.mjs --file examples/fail.html --selector "#sample" --browser "$edge"
```

기존 설치본을 사용하려면 `--playwright /path/to/playwright-core/index.mjs`를 지정합니다. `--threshold`의 기본값은 4.5이며, 1과 21을 포함한 범위에서 유한한 수를 지정할 수 있습니다. 텍스트에 맞는 기준을 선택하세요.

측정에 성공하면 CLI가 표준 출력에 JSON 객체 하나를 씁니다.

| 필드 | 의미 |
| --- | --- |
| `verdict` | 표본의 최저 대비가 기준 이상이면 `PASS`, 기준 미만이면 `FAIL` |
| `ratio` | 표본의 최저 대비. 소수점 넷째 자리까지 반올림해도 판정이 같을 때만 반올림합니다. |
| `threshold` | 반올림 전 대비와 비교하는 기준 |
| `samples` | 표본 화소 수 |
| `core` | 원본에서 배경과 다르면서 계산된 글자색과 RGB가 정확히 일치하는 화소 수. RGB 일치만으로 글자가 해당 화소를 완전히 불투명하게 덮었다고 볼 수 없습니다. |
| `discarded` | 버린 표본 수이며 항상 0 |

종료 코드 0은 `PASS`, 1은 `FAIL`, 2는 `UNMEASURABLE` 또는 잘못된 입력입니다. 코드 2일 때 CLI는 표준 오류에 `UNMEASURABLE:`과 오류 메시지의 첫 줄을 씁니다. 인식한 첫 로컬 경로부터 그 줄의 끝까지 `[local path omitted]`로 바꿉니다. 인식하지 못하는 형식의 경로는 남을 수 있습니다.

### 시험

`CONTRAST_BROWSER`를 Edge 실행 파일 경로로 설정한 뒤 `node tests/run-tests.mjs` 또는 `npm test`를 실행합니다. 기본값은 프로젝트에 설치한 Playwright Core입니다. 다른 신뢰할 수 있는 설치본을 쓰려면 `CONTRAST_PLAYWRIGHT`에 그 설치본의 인덱스 모듈 경로를 지정하세요. 통과 예제와 실패 예제는 각각 종료 코드 0과 1을 반환해야 합니다.

```powershell
$env:CONTRAST_BROWSER = $edge
node tests/run-tests.mjs
```

## 측정 범위와 한계

한 번 실행할 때 자식 요소 없이 텍스트만 든 요소 하나를 화면 크기 800 × 600, 기기 픽셀 비율 1에서 한 상태만 검사합니다. 원래 글자 채우기, 투명 채우기, 검정 채우기, 흰색 채우기 화면을 촬영합니다. `currentColor`를 쓰는 배경과 테두리를 유지하고, 계산된 스타일이나 배치 변화가 감지되면 측정을 중단합니다. 원본이나 흑백 탐침 화면 중 하나라도 투명 채우기 화면과 RGB가 다른 위치를 표본으로 씁니다. 대상의 경계 상자를 1화소 넓힌 범위 밖에서 이런 차이가 나면 측정할 수 없습니다.

계산된 전경색 하나로 칠한 글자를 측정합니다. 원래 채우기와 흑백 채우기의 각 RGB 채널 값이 투명 채우기 화면에서 예상한 방향으로 바뀌는지 확인하며, 반올림으로 인한 채널 값 1의 차이는 허용합니다. 검정 채우기 화면에서 순수한 검정이고 흰색 채우기 화면에서 순수한 흰색인 화소는 원본에서도 계산된 전경색이어야 하며, 채널 값 16까지의 차이는 허용합니다. 어긋나면 측정할 수 없습니다. 이모지 또는 글꼴의 기본·사용자 지정 팔레트에서 나온 고유색이 이 검사에 걸릴 수 있습니다. 대상 바깥의 이모지는 그 자체로 이 검사에 걸리지 않습니다.

각 표본 위치에서 계산된 불투명 글자색을 투명 채우기 화면의 배경 화소와 비교합니다. 앤티앨리어싱된 가장자리에서도 같은 글자색을 씁니다. 잡음 화소 하나가 판정을 정할 수 있습니다. `core` 조건을 만족하는 화소가 하나 이상 있어야 하며, 없으면 `UNMEASURABLE`입니다.

`PASS`는 관측한 표본에 대한 판정입니다. 글자 일부가 잘리거나 다른 요소에 가려도 남은 표본은 통과할 수 있습니다. 형제 요소가 글자를 반투명하게 덮으면 검사를 빠져나갈 수 있고, 덮인 화소도 계산된 글자색으로 대비를 구할 수 있습니다. 다른 색의 칠이 배경색과 같거나, 모든 화면에서 그대로 남거나(CSS Custom Highlight API로 칠한 범위가 그럴 수 있습니다), 완전히 덮은 화소 없이 예상한 채널 범위 안에 머물면 검사를 빠져나갈 수 있습니다. 글자 칠과 무관한 변화가 대상 범위 안에서 일어나 안정성 검사를 빠져나가면 최저 대비에 영향을 줄 수 있습니다. 앤티앨리어싱, 글꼴, 브라우저 버전, 플랫폼이 결과에 영향을 줄 수 있습니다.

다른 요소, 스크롤 위치, 화면 크기, 기기, 상호작용 상태, 동적 콘텐츠는 따로 검토해야 합니다. 글자 대비만 측정하며, 기준은 사용자가 선택합니다. WCAG 준수 여부 판정과 접근성 감사에는 추가 검사가 필요합니다.

페이지 스크립트가 실행됩니다. `--file`과 `file:` 리소스에는 허용 폴더 제한이 없습니다. Playwright 요청 라우팅에 도달한 요청 중 `file:` 외 URL과 원격 호스트가 있는 `file:` URL은 차단합니다. `--file`에 UNC 경로처럼 원격 호스트가 있는 경로를 주면 브라우저 시작 전에 거부합니다. 라우팅에서 차단된 요청이나 로컬 이미지, 글꼴, 스타일시트 요청의 실패는 대상과 무관해도 `UNMEASURABLE`로 처리합니다. 요청된 로컬 이미지의 디코딩과 글꼴(font-face) 오류 상태도 확인합니다. 요청 라우팅이 다루는 브라우저 동작에는 한계가 있으므로 격리가 필요하면 별도의 보안 경계를 사용하세요.

글자색은 불투명한 정수 `rgb()` 값으로 계산되어야 합니다. 불투명한 hex와 `rgb()` 색은 지원합니다. `color(srgb ...)`, `color(display-p3 ...)`, `oklch()` 같은 계산 형식은 지원하지 않습니다. 글자 그림자, 외곽선, 강조점, 대상에 그려지는 장식(조상에서 전파된 장식 포함), 대상 글자색과 다른 채우기 색을 감지하면 측정을 중단합니다. 따라서 기본 밑줄이 있는 링크는 측정할 수 없습니다. 대상이나 조상의 합성에 영향을 주는 불투명도, 항등이 아닌 `transform`, `translate`, `rotate`, `scale`, 필터, 혼합 모드, 클립 경로, 마스크, 글자 모양으로 잘린 배경(`background-clip: text`)도 중단 조건입니다. 대상이나 조상에 작성자가 만든 열린·닫힌 Shadow Root가 있으면 측정할 수 없으며, 대상을 슬롯에 넣는 Shadow Root도 여기에 듭니다. `details`처럼 브라우저가 제공하는 Shadow Root는 허용합니다. 표식 색이 글자색과 다른 목록 항목은 측정할 수 없습니다. `li`의 기본값처럼 점이나 번호가 상자 밖에 놓인 목록 항목도 그 표식이 글자 채우기를 따라 바뀌므로 측정할 수 없습니다. 항목의 글자를 `span` 같은 요소로 감싸고 그 요소를 선택하세요. 대상의 `::before` 또는 `::after` 생성 콘텐츠와 실행 중이거나 대기 중인 애니메이션은 지원하지 않습니다. 대상이나 조상에 매칭된 `::first-letter` 또는 `::first-line` 규칙이 글자색, 글자 채우기, 그림자, 외곽선, 강조점, 장식, 글자 모양으로 잘린 배경, 또는 `all`을 선언해도 측정할 수 없습니다. 그림자, 외곽선, 강조점, 장식을 `none`, `initial`, 0으로 둔 선언은 허용합니다. 그 밖의 글자 칠 간섭은 일부만 감지할 수 있습니다.

내보낸 `measure(original, hidden, foreground, threshold, probe)`는 크기가 같고 불투명한 RGBA 이미지를 받습니다. 이미지의 각 채널 값은 0에서 255 사이의 정수여야 하며, 전경색은 같은 범위의 RGB 채널 3개여야 합니다. 기준은 기본값 4.5이며 1에서 21까지의 유한한 수를 받습니다. 다섯째 인자를 생략하거나 `undefined` 또는 `null`을 주면 원본과 투명 채우기 화면의 RGB 차이만 표본으로 씁니다. 그 밖의 값은 유효한 RGBA 탐침 이미지여야 합니다.

보안 문제는 [gyulbit-tools/pixel-contrast의 GitHub Security Advisories](https://github.com/gyulbit-tools/pixel-contrast/security/advisories/new)에서 비공개로 신고하세요.

## License

MIT. See [LICENSE](LICENSE).
