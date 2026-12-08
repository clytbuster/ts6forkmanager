import type { GlobalVariableList, VariableType } from '@ts6/common';
import api from './client';

const base = (configId: number, sid: number) => `/servers/${configId}/vs/${sid}/global-variables`;

export const globalVariablesApi = {
  list: (configId: number, sid: number) => api.get(base(configId, sid)).then((r) => r.data as GlobalVariableList),
  create: (configId: number, sid: number, body: { name: string; value: string; type: VariableType; description: string }) =>
    api.post(base(configId, sid), body).then((r) => r.data as { id: number }),
  update: (configId: number, sid: number, id: number, body: { value: string; type: VariableType; description: string }) =>
    api.put(`${base(configId, sid)}/${id}`, body).then((r) => r.data),
  remove: (configId: number, sid: number, id: number) => api.delete(`${base(configId, sid)}/${id}`).then((r) => r.data),
};
