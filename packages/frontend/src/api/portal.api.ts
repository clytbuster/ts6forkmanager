import type { PortalGroupCheck, PortalLinkEntry, PortalSettings } from '@ts6/common';
import api from './client';

const base = (configId: number, sid: number) => `/servers/${configId}/vs/${sid}/portal`;

export const portalAdminApi = {
  settings: (configId: number, sid: number) => api.get(`${base(configId, sid)}/settings`).then((r) => r.data as PortalSettings),
  save: (configId: number, sid: number, body: PortalSettings) => api.put(`${base(configId, sid)}/settings`, body).then((r) => r.data as PortalSettings),
  groupCheck: (configId: number, sid: number) => api.get(`${base(configId, sid)}/group-check`).then((r) => r.data as PortalGroupCheck[]),
  links: (configId: number, sid: number) => api.get(`${base(configId, sid)}/links`).then((r) => r.data as PortalLinkEntry[]),
  unlink: (configId: number, sid: number, id: number) => api.delete(`${base(configId, sid)}/links/${id}`),
};
