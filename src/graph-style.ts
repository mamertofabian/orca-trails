import { nodeHeight } from './layout'
import { header } from './header'
export const css = `
*{box-sizing:border-box}
body{margin:0;color:var(--orca-foreground,#e7ebf2);background:var(--orca-background,#18191d);font:13px system-ui,sans-serif;display:flex;flex-direction:column;height:100vh;--line:color-mix(in srgb,currentColor 15%,transparent);--surface:#22262f;--ink:#9da9bd;--cyan:#65dccc;--amber:#f1b871;color-scheme:dark}
.light body{--surface:#fff;--ink:#526178;--cyan:#017368;--amber:#995600;color-scheme:light}
footer{padding:10px 12px;display:grid;gap:9px}
header{display:grid;grid-template-columns:minmax(0,1fr);padding:12px;gap:12px;border-bottom:1px solid var(--line)}
.dark header{background:color-mix(in srgb,var(--orca-background,#0a0a0a) 94%,var(--orca-foreground,#ededed))}
#bar,nav{display:flex;align-items:center;height:${header.size}px;font:500 14px/20px Inter,system-ui,sans-serif}
#bar h1{margin:0;width:${header.titleWidth}px;font:600 16px/24px Inter,system-ui,sans-serif;white-space:nowrap}
#tools-link{width:${header.toolsWidth}px;white-space:nowrap}
#bar button,nav button{padding:0;height:${header.size}px;border-radius:8px}
#reload{display:grid;place-items:center;width:${header.size}px;flex-shrink:0}
#reload svg{position:static;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none}
#reload:disabled{opacity:1}
#reload:disabled svg{animation:spin 0.85s linear infinite}
#reload:disabled path{d:path("M21 12a9 9 0 1 1-9-9")}
@keyframes spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){#reload:disabled svg{animation:none}}

.row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.spread{justify-content:space-between}
button,select,input{border-radius:7px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit;padding:6px 9px;min-width:0}
button{cursor:pointer}
nav button,.ghost{border-color:transparent}
button:hover,nav button[aria-current]{background:color-mix(in srgb,currentColor 7%,transparent)}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--cyan)}


input{flex:1;width:80px}
small,.muted{color:var(--ink);font-size:11px}
#view{flex:1;position:relative;overflow:hidden;touch-action:none;cursor:grab;user-select:none;min-height:100px;background-color:#12161d;background-image:radial-gradient(#303644 .8px,transparent .85px);background-size:17px 17px}
.light #view{background-color:#eef2f7;background-image:radial-gradient(#cdd6e0 .8px,transparent .85px)}
#view.drag{cursor:grabbing}
#world{position:absolute;top:0;left:0;transform-origin:0 0;will-change:transform}
#project{flex:1;background:var(--surface)}
#linked{width:auto}
.region{pointer-events:none;position:absolute;left:0;border-radius:12px;border:1px solid var(--line);background:color-mix(in srgb,var(--surface) 34%,transparent);padding:6px 12px;font-weight:650;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fork-point{position:absolute;z-index:1;transform:translate(-50%,-50%);max-width:182px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;border:1px solid #ac99ff;background:var(--surface);border-radius:16px;font-size:11px;padding:3px 9px}
.fork-point:hover{background:var(--surface);outline:1px solid #ac99ff}
#world path.fork{stroke:#ac99ff}
#legend span:nth-child(3):before{border-top:2px solid #ac99ff}
#world svg{position:absolute;overflow:visible;pointer-events:none}
#world path{fill:none;stroke:var(--cyan);stroke-width:2.5}
#world path.guess{stroke:var(--amber);stroke-dasharray:6 4}
.node{position:absolute;width:196px;height:${nodeHeight}px;display:grid;grid-template-rows:17px auto 1fr 14px;gap:2px;text-align:left;background:var(--surface);border:1px solid #869aba52;border-left:3px solid var(--color);box-shadow:0 3px 9px #0002;border-radius:10px;line-height:15px;padding:6px 9px;overflow:hidden}
.node:hover,.node[aria-pressed=true]{background:var(--surface);outline:2px solid var(--cyan);outline-offset:2px}
.node span,.project{font-size:13px;color:var(--color);font-weight:700}
.node .ref,.ref{font:500 12px/16px ui-monospace,monospace;color:inherit}
footer .project{font-size:14px;color:var(--cyan)}
footer .ref{font-size:13px;overflow-wrap:anywhere}
.node span,.node small{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.node .ref{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;overflow-wrap:anywhere;text-align:left;max-height:32px}
.node strong{align-self:center;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;font-weight:550;overflow-wrap:anywhere}
#tools{display:flex;align-items:center;gap:2px;position:absolute;bottom:10px;left:50%;transform:translateX(-50%);background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:3px;box-shadow:0 3px 14px #0003;cursor:default;white-space:nowrap}
#tools button{border:0;padding:5px 8px}
#legend{display:flex;gap:12px;flex-wrap:wrap;font-size:11px;color:var(--ink)}
#legend span:before{content:'';display:inline-block;vertical-align:middle;margin-right:5px;width:20px;border-top:2px solid var(--cyan)}
#legend span+span:before{border-top:2px dashed var(--amber)}
footer{border-top:1px solid var(--line);max-height:40vh;overflow:auto;overflow-wrap:anywhere}
.runs{flex:1 1 120px;max-width:100%;background:var(--surface)}
footer strong{font-size:14px}
.primary{background:var(--cyan);color:#0c2727;font-weight:600}
.light .primary{color:white}
.primary:hover{background:var(--cyan);filter:brightness(1.1)}
#error:not(:empty){padding:8px 12px;color:var(--amber);overflow-wrap:anywhere}
.hint{color:var(--amber);font-size:12px}
button:disabled{opacity:.55;cursor:default}
@media(max-width:380px){footer{padding:8px;gap:6px}}
`
