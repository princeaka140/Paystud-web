// Small shared icon set (stroke icons, inherit colour from the parent).
const PATHS = {
  home: "M3 10.5 12 3l9 7.5M5 9v11h5v-6h4v6h5V9",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15.8 8.2l-2.1 5.5-5.5 2.1 2.1-5.5 5.5-2.1Z",
  book: "M12 6.6C9.4 4.7 6.2 4.1 2.5 4.5v14c3.7-.4 6.9.2 9.5 2.1 2.6-1.9 5.8-2.5 9.5-2.1v-14c-3.7-.4-6.9.2-9.5 2.1Zm0 0v14",
  cap: "m2 9 10-5 10 5-10 5L2 9Zm4 2v5c3.9 3.2 8.1 3.2 12 0v-5M22 9v7",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM16 16l5 5",
  arrowUpRight: "M6 18 18 6M6 6h12v12",
  back: "M19 12H5m6 6-6-6 6-6",
  check: "m5 12 4 4 10-10",
  leaf: "M12 21v-9M12 16c-6 0-9-4-9-9 6 0 9 3 9 9Zm0-3c0-6 4-10 10-10 0 6-4 10-10 10Z",
  copy: "M9 8h11v13H9zM16 8V3H4v13h5",
  layers: "m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  bolt: "m13 2-9 12h7l-1 8 10-13h-8l1-7Z",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z",
  token: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15 8.5c-4-3.3-8.5 2-3 3.5 6 1.5 1 7-3.2 3.4M12 6v12",
  chevron: "m9 5 7 7-7 7",
  plus: "M12 5v14M5 12h14",
  wallet: "M20 7H5a2 2 0 0 1 0-4h13v4Zm0 0a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5M16 13.5h.01",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z",
  calendar: "M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z",
  flame: "M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9Z",
  users: "M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-1a4 4 0 0 0-3-3.9M16 4.1a3.5 3.5 0 0 1 0 6.8",
  cards: "M12 3 3 8l9 5 9-5-9-5ZM3 12.5l9 5 9-5M3 17l9 5 9-5",
  help: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 16.5h.01",
  partner: "M7 8h12M7 8l3-3M7 8l3 3M17 16H5M17 16l-3-3M17 16l-3 3",
  flask: "M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9V3M7.5 15h9",
  arc: "M3 20h18M4 20C7 8 17 8 20 20M12 9.2h.01",
  dna: "M7 3c0 6 10 6 10 12s-3 6-3 6M17 3c0 6-10 6-10 12s3 6 3 6M8.5 7h7M8.5 17h7",
  arrow: "M5 12h14M13 6l6 6-6 6",
  play: "M7 4.5v15l12-7.5-12-7.5Z",
  reset: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5",
  save: "M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  external: "M14 4h6v6M20 4l-9 9M18 14v5H5V6h5",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3ZM9 12l2 2 4-4",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5",
  chat: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z",
};

export default function Icon({ name, size = 18, className = "" }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill={name === "play" ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
