import 'server-only';
import { DatabaseClient } from './query';

// Owner connection. Call only after checking API, scheduler or clinic access.
export function createAdminClient() {
  return new DatabaseClient('admin');
}
