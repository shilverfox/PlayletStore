import image from '@ohos.multimedia.image';
import { ComponentBuilderContext, RNComponentContext, Descriptor, RNViewBase } from '@rnoh/react-native-openharmony';
import { ImageTokenBinding, ImageTokenRegistry } from './ImageTokenRegistry';
interface TokenRawProps { binding: ImageTokenBinding | null; resizeMode: string; }
type TokenDescriptor = Descriptor<'FoundationImageView', Record<string, Object>, Record<string, Object>, TokenRawProps>;
@Builder
export function buildFoundationImageView(ctx: ComponentBuilderContext) {
  FoundationImageView({ ctx: ctx.rnComponentContext, tag: ctx.tag });
}
@Component
struct FoundationImageView {
  ctx!: RNComponentContext;
  tag: number = 0;
  @State private pixels: image.PixelMap | undefined = undefined;
  @State private fit: ImageFit = ImageFit.Cover;
  private descriptor: TokenDescriptor | undefined = undefined;
  private cleanups: (() => void)[] = [];
  aboutToAppear(): void {
    this.descriptor = this.ctx.descriptorRegistry.getDescriptor<TokenDescriptor>(this.tag);
    this.cleanups.push(this.ctx.descriptorRegistry.subscribeToDescriptorChanges(this.tag, (next) => {
      this.descriptor = next as TokenDescriptor;
      this.refresh();
    }));
    this.cleanups.push(ImageTokenRegistry.subscribe(() => this.refresh()));
    this.refresh();
  }
  private refresh(): void {
    this.pixels = ImageTokenRegistry.read(this.descriptor?.rawProps.binding ?? null, this.ctx.rnInstance.getId());
    const mode = this.descriptor?.rawProps.resizeMode ?? 'cover';
    this.fit = mode === 'contain' ? ImageFit.Contain : mode === 'stretch' ? ImageFit.Fill :
      mode === 'center' ? ImageFit.None : ImageFit.Cover;
  }
  aboutToDisappear(): void {
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups = [];
    this.descriptor = undefined;
    this.pixels = undefined;
  }
  build() {
    RNViewBase({ ctx: this.ctx, tag: this.tag }) {
      if (this.pixels) {
        Image(this.pixels).width('100%').height('100%').objectFit(this.fit).draggable(false)
      }
    }
  }
}
