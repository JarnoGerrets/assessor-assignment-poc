// The directory supplies the identity and domain. Storage only remembers a tab's choice.
const key = 'assessorAssignment.demoUserId';

export function initialDemoUser(users) {
  let id;
  try { id = sessionStorage.getItem(key); }
  catch { return users[0]; }
  return users.find(user => user.userId === id) ?? users[0];
}

export function rememberDemoUser(userId) {
  try { sessionStorage.setItem(key, userId); }
  catch {
    // Avoid restoring a stale choice if the browser blocks writes but allows removal.
    try { sessionStorage.removeItem(key); }
    catch { /* The active user still works without storage. */ }
  }
}
