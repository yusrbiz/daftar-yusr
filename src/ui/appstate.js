// حالة عامة للتطبيق خارج البيانات (التحديثات، حالة النسخ الاحتياطي ...)
import { useState, useEffect } from './h.js';

export const APP = { update: null, backup: { running: false, last: null, error: null }, info: { version: '1.0.0', build: '1' }, bio: { available: false }, notif: '' };
const subs = new Set();
export function setApp(patch) {
  Object.assign(APP, patch);
  for (const f of subs) f();
}
export function useApp() {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((x) => x + 1); subs.add(f); return () => subs.delete(f); }, []);
  return APP;
}
