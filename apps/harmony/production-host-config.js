/** Build-owned configuration, credentials and installation identity.
 * Supply {session:{appId,environment,baseUrl,authProvider:{validate,refresh}},
 * release:{...trusted release configuration}}. The endpoint is HTTPS and the
 * environment must match compiled native Session initialization. Native Session
 * is restored through all five cleanup domains before Boot health is marked.
 * No authentication implementation or installation identity is invented here.
 * An integrator supplies this explicitly; no diagnostic policy is imported.
 */
export const productionHostConfiguration = undefined;
