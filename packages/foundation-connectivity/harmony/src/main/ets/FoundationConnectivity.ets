import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import connection from '@ohos.net.connection';
import util from '@ohos.util';
interface Request {
  protocolVersion: number;
}
interface State {
  schemaVersion: number;
  realmId: string;
  sequence: number;
  connection: string;
  type: string;
  validated: string;
  expensive: boolean | null;
  constrained: boolean | null;
}
export class FoundationConnectivity extends UITurboModule {
  private monitor: connection.NetConnection;
  private closed: boolean = false;
  private subscribed: boolean = false;
  private count: number = 0;
  private epoch: number = 0;
  private state: State = {
    schemaVersion: 1,
    realmId: util.generateRandomUUID(false),
    sequence: 0,
    connection: 'unknown',
    type: 'unknown',
    validated: 'unknown',
    expensive: null,
    constrained: null
  };
  constructor(ctx: UITurboModuleContext) {
    super(ctx);
    this.monitor = connection.createNetConnection();
    this.monitor.on('netAvailable', () => {
      this.refresh();
    });
    this.monitor.on('netLost', () => {
      this.refresh();
    });
    this.monitor.on('netCapabilitiesChange', () => {
      this.refresh();
    });
    this.monitor.on('netUnavailable', () => {
      this.refresh();
    });
    this.monitor.register((error) => {
      if (error) return;
      this.subscribed = true;
      if (this.closed) {
        this.monitor.unregister(() => {});
        return;
      }
      this.refresh();
    });
  }
  private async refresh(): Promise<void> {
    const epoch = ++this.epoch;
    let connected = 'unknown',
      type = 'unknown',
      validated = 'unknown';
    let expensive: boolean | null = null;
    try {
      const net = await connection.getDefaultNet();
      if (net.netId === 0) {
        connected = 'disconnected';
        type = 'none';
        validated = 'no';
      } else {
        const caps = await connection.getNetCapabilities(net);
        connected = 'connected';
        const types = caps.bearerTypes;
        type = types.includes(connection.NetBearType.BEARER_VPN)
          ? 'vpn'
          : types.includes(connection.NetBearType.BEARER_WIFI)
            ? 'wifi'
            : types.includes(connection.NetBearType.BEARER_CELLULAR)
              ? 'cellular'
              : types.includes(connection.NetBearType.BEARER_ETHERNET)
                ? 'ethernet'
                : 'other';
        const networkCap = caps.networkCap;
        if (networkCap) {
          validated = networkCap.includes(connection.NetCap.NET_CAPABILITY_VALIDATED)
            ? 'yes'
            : 'no';
          expensive = !networkCap.includes(connection.NetCap.NET_CAPABILITY_NOT_METERED);
        }
      }
    } catch (error) {}
    if (this.closed || epoch !== this.epoch) return;
    this.state = {
      schemaVersion: 1,
      realmId: this.state.realmId,
      sequence: this.state.sequence + 1,
      connection: connected,
      type,
      validated,
      expensive,
      constrained: null
    };
    if (this.count > 0) this.ctx.rnInstance.emitDeviceEvent('FoundationConnectivity', this.state);
  }
  async getSnapshot(input: Request): Promise<State> {
    if (this.closed) throw new Error('E_DISPOSED');
    if (!input || Object.keys(input).join(',') !== 'protocolVersion' || input.protocolVersion !== 1)
      throw new Error('E_UNSUPPORTED');
    return this.state;
  }
  addListener(name: string): void {
    if (!this.closed && name === 'FoundationConnectivity') this.count++;
  }
  removeListeners(count: number): void {
    if (Number.isSafeInteger(count) && count >= 0) this.count = Math.max(0, this.count - count);
  }
  override __onDestroy__(): void {
    this.closed = true;
    this.epoch++;
    this.count = 0;
    if (this.subscribed) this.monitor.unregister(() => {});
  }
}
