#import <FoundationNativePermissions/FoundationPermissions.h>
#import "FoundationNativeScannerViewController.h"
#include <atomic>
@implementation FoundationNativeScannerViewController {
  std::atomic<bool> _nativeTerminal;
  AVCaptureSession *_session;
  AVCaptureVideoPreviewLayer *_preview;
  dispatch_queue_t _captureQueue;
  void (^_completion)(NSString *, NSString *);
  BOOL _terminal;
  BOOL _started;
}
- (instancetype)initWithCompletion:(void (^)(NSString *, NSString *))completion {
  if ((self = [super init])) {
    _nativeTerminal.store(false);
    _completion = [completion copy];
    _captureQueue = dispatch_queue_create("foundation.debug.capture", DISPATCH_QUEUE_SERIAL);
    self.modalPresentationStyle = UIModalPresentationFullScreen;
  }
  return self;
}
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.blackColor;
  UILabel *label = [UILabel new];
  label.text = @"Scan an internal debug QR code";
  label.textColor = UIColor.whiteColor;
  label.textAlignment = NSTextAlignmentCenter;
  label.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:label];
  UIButton *cancel = [UIButton buttonWithType:UIButtonTypeSystem];
  [cancel setTitle:@"Cancel" forState:UIControlStateNormal];
  cancel.tintColor = UIColor.whiteColor;
  cancel.translatesAutoresizingMaskIntoConstraints = NO;
  [cancel addTarget:self
                action:@selector(cancelPressed)
      forControlEvents:UIControlEventTouchUpInside];
  [self.view addSubview:cancel];
  [NSLayoutConstraint activateConstraints:@[
    [label.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor constant:24],
    [label.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
    [label.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:8],
    [cancel.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor
                                        constant:-24],
    [cancel.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
    [cancel.heightAnchor constraintEqualToConstant:50]
  ]];
  [NSNotificationCenter.defaultCenter addObserver:self
                                         selector:@selector(backgrounded)
                                             name:UIApplicationDidEnterBackgroundNotification
                                           object:nil];
  [NSNotificationCenter.defaultCenter addObserver:self
                                         selector:@selector(interrupted)
                                             name:AVCaptureSessionWasInterruptedNotification
                                           object:nil];
  [NSNotificationCenter.defaultCenter addObserver:self
                                         selector:@selector(cameraFailed)
                                             name:AVCaptureSessionRuntimeErrorNotification
                                           object:nil];
}
- (void)viewDidAppear:(BOOL)animated {
  [super viewDidAppear:animated];
  if (_started || _terminal)
    return;
  _started = YES;
  __weak FoundationNativeScannerViewController *weakSelf = self;
  FoundationRequestCameraPermission(^(NSString *error) {
    FoundationNativeScannerViewController *self = weakSelf;
    if (!self || self->_terminal)
      return;
    if (error)
      [self finish:nil code:error];
    else
      [self startCamera];
  });
}
- (void)startCamera {
  if (_terminal)
    return;
  AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  if (!device) {
    [self finish:nil code:@"E_NO_CAMERA"];
    return;
  }
  _session = [AVCaptureSession new];
  _session.sessionPreset = AVCaptureSessionPresetHigh;
  _preview = [AVCaptureVideoPreviewLayer layerWithSession:_session];
  _preview.videoGravity = AVLayerVideoGravityResizeAspectFill;
  _preview.frame = self.view.bounds;
  [self.view.layer insertSublayer:_preview atIndex:0];
  __weak FoundationNativeScannerViewController *weakSelf = self;
  AVCaptureSession *session = _session;
  dispatch_async(_captureQueue, ^{
    FoundationNativeScannerViewController *strongSelf = weakSelf;
    if (!strongSelf || strongSelf->_nativeTerminal.load())
      return;
    NSError *error = nil;
    AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:&error];
    AVCaptureMetadataOutput *output = [AVCaptureMetadataOutput new];
    [session beginConfiguration];
    if (!input || ![session canAddInput:input]) {
      [session commitConfiguration];
      [strongSelf finish:nil code:@"E_SCAN"];
      return;
    }
    [session addInput:input];
    if (![session canAddOutput:output]) {
      [session commitConfiguration];
      [strongSelf finish:nil code:@"E_SCAN"];
      return;
    }
    [session addOutput:output];
    [output setMetadataObjectsDelegate:strongSelf queue:dispatch_get_main_queue()];
    if (![output.availableMetadataObjectTypes containsObject:AVMetadataObjectTypeQRCode]) {
      [session commitConfiguration];
      [strongSelf finish:nil code:@"E_SCAN"];
      return;
    }
    output.metadataObjectTypes = @[ AVMetadataObjectTypeQRCode ];
    [session commitConfiguration];
    if (!strongSelf->_nativeTerminal.load())
      [session startRunning];
  });
}
- (void)viewDidLayoutSubviews {
  [super viewDidLayoutSubviews];
  _preview.frame = self.view.bounds;
}
- (void)metadataOutput:(AVCaptureMetadataOutput *)output
    didOutputMetadataObjects:(NSArray<__kindof AVMetadataObject *> *)objects
              fromConnection:(AVCaptureConnection *)connection {
  for (AVMetadataObject *object in objects)
    if ([object isKindOfClass:AVMetadataMachineReadableCodeObject.class] &&
        [object.type isEqual:AVMetadataObjectTypeQRCode]) {
      NSString *value = ((AVMetadataMachineReadableCodeObject *)object).stringValue;
      if (value.length > 0 && value.length <= 16384) {
        [self finish:value code:nil];
        return;
      }
    }
}
- (void)finish:(NSString *)value code:(NSString *)code {
  if (!NSThread.isMainThread) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finish:value code:code];
    });
    return;
  }
  if (_terminal)
    return;
  _terminal = YES;
  _nativeTerminal.store(true);
  AVCaptureSession *session = _session;
  // The serial capture barrier drains configuration/start and stops the actual
  // camera before a native result or cleanup confirmation can be published.
  dispatch_sync(_captureQueue, ^{
    [session stopRunning];
    for (AVCaptureOutput *output in session.outputs)
      if ([output isKindOfClass:AVCaptureMetadataOutput.class])
        [(AVCaptureMetadataOutput *)output setMetadataObjectsDelegate:nil queue:NULL];
  });
  if (_completion) {
    void (^completion)(NSString *, NSString *) = _completion;
    _completion = nil;
    completion(value, code);
  }
}
- (void)cancelAndDrainWithCode:(NSString *)code {
  if (NSThread.isMainThread)
    [self finish:nil code:code];
  else
    dispatch_sync(dispatch_get_main_queue(), ^{
      [self finish:nil code:code];
    });
  // Even an already-terminal controller may retain queued capture work.
  dispatch_sync(_captureQueue, ^{
                });
}
- (void)cancelWithCode:(NSString *)code {
  [self cancelAndDrainWithCode:code];
}
- (void)cancelPressed {
  [self finish:nil code:@"E_CANCELLED"];
}
- (void)backgrounded {
  [self finish:nil code:@"E_BACKGROUND"];
}
- (void)interrupted {
  [self finish:nil code:@"E_BACKGROUND"];
}
- (void)cameraFailed {
  [self finish:nil code:@"E_SCAN"];
}
- (void)viewDidDisappear:(BOOL)animated {
  [super viewDidDisappear:animated];
  if (!_terminal && self.presentingViewController == nil)
    [self finish:nil code:@"E_CANCELLED"];
}
- (void)dealloc {
  [NSNotificationCenter.defaultCenter removeObserver:self];
  AVCaptureSession *session = _session;
  dispatch_async(_captureQueue, ^{
    [session stopRunning];
  });
}
@end
