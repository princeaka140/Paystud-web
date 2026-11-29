const STORAGE_KEY = "paystud-study-progress-v1";
const CHANGE_EVENT = "paystud:study-progress-change";

const dayKey = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

function readProgress() {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? JSON.parse(saved) : {};
}

export function recordStudyActivity(ownerKey, date = new Date()) {
  if (!ownerKey) return;
  const progress = readProgress();
  const days = Array.isArray(progress[ownerKey]) ? progress[ownerKey] : [];
  const today = dayKey(date);
  if (days.includes(today)) return;

  progress[ownerKey] = [...days, today];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function readStudyStreak(ownerKey, date = new Date()) {
  if (!ownerKey) return 0;
  const days = new Set(readProgress()[ownerKey] || []);
  const cursor = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);

  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function subscribeToStudyProgress(callback) {
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
