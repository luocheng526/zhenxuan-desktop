#import <AppKit/AppKit.h>
#import <Sparkle/Sparkle.h>

@interface ZXInstaller : NSObject <SPUUserDriver, SPUUpdaterDelegate>
@property(nonatomic, copy) NSString *feed;
@property(nonatomic, copy) NSString *expectedVersion;
@end

@implementation ZXInstaller
- (NSString *)feedURLStringForUpdater:(SPUUpdater *)updater { return self.feed; }

- (void)showUpdatePermissionRequest:(SPUUpdatePermissionRequest *)request reply:(void (^)(SUUpdatePermissionResponse *))reply {
    reply([[SUUpdatePermissionResponse alloc] initWithAutomaticUpdateChecks:NO sendSystemProfile:NO]);
}

- (void)showUserInitiatedUpdateCheckWithCancellation:(void (^)(void))cancellation {}

- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)item state:(SPUUserUpdateState *)state reply:(void (^)(SPUUserUpdateChoice))reply {
    if (item.informationOnlyUpdate || ![item.versionString isEqualToString:self.expectedVersion]) {
        reply(SPUUserUpdateChoiceDismiss);
        fputs("Unexpected Sparkle update version\n", stderr);
        exit(2);
    }
    reply(SPUUserUpdateChoiceInstall);
}

- (void)showUpdateReleaseNotesWithDownloadData:(SPUDownloadData *)data {}
- (void)showUpdateReleaseNotesFailedToDownloadWithError:(NSError *)error {}
- (void)showDownloadInitiatedWithCancellation:(void (^)(void))cancellation {}
- (void)showDownloadDidReceiveExpectedContentLength:(uint64_t)length {}
- (void)showDownloadDidReceiveDataOfLength:(uint64_t)length {}
- (void)showDownloadDidStartExtractingUpdate {}
- (void)showExtractionReceivedProgress:(double)progress {}

- (void)showReadyToInstallAndRelaunch:(void (^)(SPUUserUpdateChoice))reply {
    reply(SPUUserUpdateChoiceInstall);
}

- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)terminated retryTerminatingApplication:(void (^)(void))retry {}
- (void)dismissUpdateInstallation {}

- (void)showUpdateInstalledAndRelaunched:(BOOL)relaunched acknowledgement:(void (^)(void))acknowledgement {
    acknowledgement();
}

- (void)showUpdateNotFoundWithError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
    fprintf(stderr, "Sparkle could not find the expected update: %s\n", error.description.UTF8String);
    acknowledgement();
}

- (void)showUpdaterError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
    fprintf(stderr, "Sparkle update failed: %s\n", error.description.UTF8String);
    acknowledgement();
}

- (void)updater:(SPUUpdater *)updater didFinishUpdateCycleForUpdateCheck:(SPUUpdateCheck)check error:(NSError *)error {
    if (error) fprintf(stderr, "%s\n", error.description.UTF8String);
    exit(error ? 1 : 0);
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 4) return 64;
        NSURL *feed = [NSURL URLWithString:@(argv[2])];
        if (![feed.scheme isEqual:@"http"] || ![feed.host isEqual:@"127.0.0.1"]) return 64;
        NSBundle *bundle = [NSBundle bundleWithPath:@(argv[1])];
        if (!bundle) return 66;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];

        ZXInstaller *driver = [ZXInstaller new];
        driver.feed = feed.absoluteString;
        driver.expectedVersion = @(argv[3]);
        SPUUpdater *updater = [[SPUUpdater alloc] initWithHostBundle:bundle applicationBundle:bundle userDriver:driver delegate:driver];
        NSError *error = nil;
        if (![updater startUpdater:&error]) {
            fprintf(stderr, "Sparkle could not start: %s\n", error.description.UTF8String);
            return 1;
        }
        [updater checkForUpdates];
        [NSApp run];
        // Keep the objects alive while Sparkle drives installation.
        (void)updater.canCheckForUpdates;
        (void)driver.feed;
    }
    return 1;
}
