import type { TelegramBotStatus, TelegramLinkCode, TelegramLinkInfo, TelegramMe, TelegramSettings, TelegramSettingsInput } from '@ts6/common';
import api from './client';

export interface TelegramSettingsView {
  settings: TelegramSettings;
  status: TelegramBotStatus;
}

export const telegramApi = {
  settings: () => api.get('/telegram/settings').then((r) => r.data as TelegramSettingsView),
  saveSettings: (input: TelegramSettingsInput) => api.put('/telegram/settings', input).then((r) => r.data as TelegramSettingsView),
  links: () => api.get('/telegram/links').then((r) => r.data as TelegramLinkInfo[]),
  removeLink: (userId: number) => api.delete(`/telegram/links/${userId}`).then((r) => r.data),
  me: () => api.get('/telegram/me').then((r) => r.data as TelegramMe),
  createCode: () => api.post('/telegram/me/code').then((r) => r.data as TelegramLinkCode),
  unlink: () => api.delete('/telegram/me').then((r) => r.data),
};
