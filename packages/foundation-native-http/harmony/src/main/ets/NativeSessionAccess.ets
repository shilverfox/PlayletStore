/** Trusted native injection only. No RN method installs a Session authority. */
export interface HttpSessionIdentity { accountId:string|null;appId:string;environment:string;generation:number;installation:string; }
export interface HttpSessionFence { installation:string;bootId:string;realmId:string;environment:string;generation:number;revision:number; }
export interface NativeSessionAccess {
 assertAvailable():Promise<void>;
 withFence<T>(identity:HttpSessionIdentity,fence:HttpSessionFence,authentication:string,work:(token:string|null)=>Promise<T>):Promise<T>;
 retireIdentity(identity:HttpSessionIdentity,work:()=>Promise<void>):Promise<void>;
}
