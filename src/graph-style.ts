import { nodeHeight } from './layout'
export const css = `
.trails-graph {
.graph-filters{display:grid;grid-template-columns:minmax(0,1fr);padding:12px;gap:12px;border-bottom:1px solid var(--line)}
.row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
input[type=search]{flex:1;width:80px}
small{color:var(--ink);font-size:11px}
.node{--color:hsl(var(--hue) 68% 73%)}
.light & .node{--color:hsl(var(--hue) 68% 33%)}
#view{flex:1;position:relative;overflow:hidden;touch-action:none;cursor:grab;user-select:none;min-height:100px;background-color:#12161d;background-image:radial-gradient(#303644 .8px,transparent .85px);background-size:17px 17px}
.light & #view{background-color:#eef2f7;background-image:radial-gradient(#cdd6e0 .8px,transparent .85px)}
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
footer{padding:10px 12px;display:grid;gap:9px;border-top:1px solid var(--line);max-height:40vh;overflow:auto;overflow-wrap:anywhere}
.runs{flex:1 1 120px;max-width:100%;background:var(--surface)}
footer strong{font-size:14px}
.primary{background:var(--cyan);color:#0c2727;font-weight:600}
.light & .primary{color:white}
.primary:hover{background:var(--cyan);filter:brightness(1.1)}
#map-message:not(:empty){padding:8px 12px;color:var(--amber);overflow-wrap:anywhere}
.hint{color:var(--amber);font-size:12px}
button:disabled{opacity:.55;cursor:default}
@media(max-width:380px){footer{padding:8px;gap:6px}}
}
`
