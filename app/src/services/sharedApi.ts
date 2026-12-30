import { callApi } from './apiBridge';

export const storageApi = {
  getFiles: (folder_id?: number) => callApi<any[]>('cmd_get_files', { folderId: folder_id ?? null }),
  getBandwidth: () => callApi<{ up_bytes: number; down_bytes: number }>('cmd_get_bandwidth'),
};

export const duplicateApi = {
  getFiles: (folder_id?: number) => callApi<any[]>('cmd_get_files', { folderId: folder_id ?? null }),
  getFileHash: async (_folder_id: number, _message_id: number) => ({ hash: '' }),
  deleteFile: (message_id: number, folder_id?: number) => callApi<boolean>('cmd_delete_file', { messageId: message_id, folderId: folder_id ?? null }),
};

export const schemaApi = {
  getSchemaCheck: async () => ({ supabase_configured: false, tables: [], healthy: true }),
};