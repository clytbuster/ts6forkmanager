import type { BotSecretInfo } from '@ts6/common';
import api from './client';

const base = (configId: number, sid: number) => `/servers/${configId}/vs/${sid}/bot-secrets`;

/** The value goes up as `secret` and never comes back. */
export const botSecretsApi = {
  list: (configId: number, sid: number) => api.get(base(configId, sid)).then((r) => r.data as BotSecretInfo[]),
  create: (configId: number, sid: number, body: { name: string; secret: string; allowedHosts: string[]; description: string }) =>
    api.post(base(configId, sid), body).then((r) => r.data as { id: number }),
  update: (configId: number, sid: number, id: number, body: { secret?: string; allowedHosts: string[]; description: string }) =>
    api.put(`${base(configId, sid)}/${id}`, body).then((r) => r.data),
  remove: (configId: number, sid: number, id: number) => api.delete(`${base(configId, sid)}/${id}`).then((r) => r.data),
};
