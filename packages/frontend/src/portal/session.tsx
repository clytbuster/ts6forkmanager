import { createContext, useContext } from 'react';
import type { PortalProfile } from '@ts6/common';

// What every page of the signed-in portal can read: the identity's profile as the frame loaded it
// (including the functions it may open), and a way to load it again after a change.

export interface PortalSessionValue {
  profile: PortalProfile;
  reload: () => void;
}

export const PortalSessionContext = createContext<PortalSessionValue | null>(null);

export function usePortalSession(): PortalSessionValue {
  const value = useContext(PortalSessionContext);
  if (!value) throw new Error('usePortalSession outside the signed-in portal frame');
  return value;
}
