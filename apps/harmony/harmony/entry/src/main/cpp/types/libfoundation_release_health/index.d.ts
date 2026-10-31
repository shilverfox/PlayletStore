export const install:(json:string)=>string;
export const addResource:(json:string)=>string;
export const imageUri:(token:string)=>string;
export const prepare:(planId:string)=>string;
export const consume:(token:string,publish:()=>void)=>void;
export const revoke:(planId:string)=>void;
export const prepareAck:(json:string)=>string;
