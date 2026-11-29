const STORAGE_KEY = "paystud-community-v1";
const CHANGE_EVENT = "paystud:community-change";

const emptyData = () => ({ questions: [], pairRequests: [], groups: [], labs: [], points: {} });

export function readCommunityData() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return emptyData();

  const parsed = JSON.parse(saved);
  return {
    ...emptyData(),
    ...parsed,
    questions: Array.isArray(parsed.questions) ? parsed.questions : [],
    pairRequests: Array.isArray(parsed.pairRequests) ? parsed.pairRequests : [],
    groups: Array.isArray(parsed.groups) ? parsed.groups : [],
    labs: Array.isArray(parsed.labs) ? parsed.labs : [],
    points: parsed.points && typeof parsed.points === "object" ? parsed.points : {},
  };
}

export function writeCommunityData(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeToCommunity(callback) {
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
