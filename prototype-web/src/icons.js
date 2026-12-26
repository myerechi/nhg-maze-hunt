// Small one-colour icons (64 x 64), coloured by the surrounding text.
const P = {
  mix: 'M10 10h44v44H10zM20 15a5 5 0 1 0 .01 0zM44 15a5 5 0 1 0 .01 0zM32 27a5 5 0 1 0 .01 0zM20 39a5 5 0 1 0 .01 0zM44 39a5 5 0 1 0 .01 0z',
  gun: 'M5 18h50v4h4v8H37l-3 8h-9l-6 18H7l6-22H5zM28 30l-2 5h5l2-5z',
  knife: 'M3 41C14 26 28 18 41 17v18H9zM43 13h4v26h-4zM49 20h13v13H49z',
  shotgun: 'M2 20h41v5H2zM2 26h41v4H2zM11 32h19v7H11zM43 18h9l10 12v16l-15-12h-4z',
  axe: 'M27 6h7v54h-7zM36 8c9 0 16-3 21-7 5 13 5 25 0 37-5-5-12-8-21-8zM18 10h7v15h-7z',
  dash: 'M4 12h14l18 20-18 20H4l16-20zM28 12h14l18 20-18 20H28l16-20z',
  smoke: 'M19 50a13 13 0 0 1-2-26 17 17 0 0 1 32-3 15 15 0 0 1-1 29z',
  trap: 'M4 50h56v6H4zM8 47l7-27 7 27zM25 47l7-35 7 35zM42 47l7-27 7 27z',
  shield: 'M32 4l24 9v17c0 15-10 25-24 30C18 55 8 45 8 30V13zM32 13v38c9-4 15-11 15-21V19z',
  portal: 'M32 4c13 0 20 13 20 28S45 60 32 60 12 47 12 32 19 4 32 4zM32 13c-7 0-11 9-11 19s4 19 11 19 11-9 11-19-4-19-11-19z',
  rush: 'M3 14h20v6H3zM8 27h17v6H8zM3 40h20v6H3zM29 10l31 20-31 20V37h-3V23h3z',
  xray: 'M32 14c14 0 24 9 29 18-5 9-15 18-29 18S8 41 3 32c5-9 15-18 29-18zM32 21a11 11 0 1 0 .01 0zM32 27a5 5 0 1 1-.01 0z',
  breach: 'M4 8h17l4 9-6 8 5 8-7 9 4 14H4zM60 8H43l-4 9 6 8-5 8 7 9-4 14h17zM32 20l3 9 8 3-8 3-3 9-3-9-8-3 8-3z',
  smash: 'M29 4h7v56h-7zM38 7c8 0 15-3 20-7 5 12 5 24 0 35-5-5-12-8-20-8zM4 8h14v10H4zM4 23h9v10H4zM17 23h8v10h-8zM4 38h14v10H4z',
  skull: 'M32 5c15 0 24 10 24 23 0 8-3 13-9 16v10H17V44c-6-3-9-8-9-16C8 15 17 5 32 5zM22 24a6 6 0 1 0 .01 0zM42 24a6 6 0 1 0 .01 0z',
};

export const icon = (id) => `<svg class="ic" viewBox="0 0 64 64" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${P[id] || P.mix}"/></svg>`;
