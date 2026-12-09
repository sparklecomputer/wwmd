// The results this browser uploaded, and the token that deletes each one. They're kept in the
// browser only: the site has no accounts, so this is what makes a result yours to delete.

const key = (id: string) => `delete:${id}`;

export function rememberDeleteToken(id: string, token: string) {
  try {
    localStorage.setItem(key(id), token);
  } catch {
    // Storage is off (a private window, say). The result still works; it just can't be deleted from here.
  }
}

export function deleteTokenOf(id: string): string | null {
  try {
    return localStorage.getItem(key(id));
  } catch {
    return null;
  }
}

export function forgetDeleteToken(id: string) {
  try {
    localStorage.removeItem(key(id));
  } catch {
    // Nothing to forget.
  }
}
