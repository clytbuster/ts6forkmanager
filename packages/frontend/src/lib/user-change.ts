/** What the auth store holds about the signed-in user, as far as it matters here. */
interface UserState {
  user: { id: number } | null;
}

/** The store's own subscribe (zustand hands the new and the previous state to each listener). */
type Subscribe<S extends UserState> = (listener: (state: S, previous: S) => void) => () => void;

/**
 * Calls `onChange` once the signed-in user is no longer the one before: a logout (also one the API
 * client does itself when a refresh is refused), a login as someone else without logging out first,
 * or another tab's login/logout read back from storage. Not on a first login (nobody before) - after
 * a logout everything was already cleared - and not when the same user's tokens or role change.
 */
export function onUserChange<S extends UserState>(subscribe: Subscribe<S>, onChange: () => void): () => void {
  return subscribe((state, previous) => {
    const before = previous.user?.id ?? null;
    const now = state.user?.id ?? null;
    if (before !== null && before !== now) onChange();
  });
}
