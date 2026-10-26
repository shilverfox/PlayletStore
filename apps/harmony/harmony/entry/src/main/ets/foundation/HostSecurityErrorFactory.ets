import { SecurityErrorFactory } from '@foundation/native-security';
import { FoundationError } from './FoundationNetwork';
/** Keep the old host Error constructor identity without coupling the HAR to HTTP. */
export const hostSecurityErrorFactory: SecurityErrorFactory = (code: string, message: string): Error => new FoundationError(code, message);
