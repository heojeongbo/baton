//go:build darwin && !cli

#import <Cocoa/Cocoa.h>
#import <UserNotifications/UserNotifications.h>
extern void batonNavigate(char *, char *);

static NSString *const alertsKey = @"BatonTaskAlerts";
@interface BatonMenu : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic, strong) NSStatusItem *item;
@property(nonatomic, strong) NSDictionary *view;
@end
static BatonMenu *controller;

@implementation BatonMenu
- (instancetype)init {
    self = [super init];
    if (self) {
        self.item = [[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
        NSImage *icon = [NSApp.applicationIconImage copy];
        icon.size = NSMakeSize(18, 18);
        self.item.button.image = icon;
        self.item.button.imagePosition = NSImageLeading;
        self.item.button.font = [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightMedium];
        self.item.button.accessibilityLabel = @"Baton";
        if (NSBundle.mainBundle.bundleIdentifier)
            [UNUserNotificationCenter currentNotificationCenter].delegate = self;
    }
    return self;
}
- (void)open:(NSMenuItem *)sender {
    [NSApp unhide:nil];
    [NSApp activateIgnoringOtherApps:YES];
    for (NSWindow *window in NSApp.windows) {
        if (window.canBecomeMainWindow) {
            if (window.miniaturized)
                [window deminiaturize:nil];
            [window makeKeyAndOrderFront:nil];
            break;
        }
    }
    NSDictionary *task = sender.representedObject;
    if (task[@"Thread"] && task[@"Project"]) {
        batonNavigate((char *)[task[@"Project"] UTF8String], (char *)[task[@"Thread"] UTF8String]);
    }
}
- (NSMenuItem *)add:(NSString *)label to:(NSMenu *)menu action:(SEL)action {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:label action:action keyEquivalent:@""];
    item.target = self;
    [menu addItem:item];
    return item;
}
- (void)render {
    NSString *title = self.view[@"Title"];
    self.item.button.title = title.length ? [@" " stringByAppendingString:title] : @"";
    self.item.button.toolTip = [@"Baton · " stringByAppendingString:self.view[@"Summary"]];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Baton"];
    [self add:self.view[@"Summary"] to:menu action:NULL];
    [menu addItem:NSMenuItem.separatorItem];
    for (NSDictionary *task in self.view[@"Tasks"]) {
        NSString *status = task[@"Status"];
        NSString *icon = [status isEqual:@"paused"] ? @"Ⅱ" : ([status isEqual:@"stopping"] ? @"■" : @"●");
        NSString *suffix = [status isEqual:@"paused"]
                               ? @"승인 대기"
                               : ([status isEqual:@"stopping"]
                                      ? @"중지 중"
                                      : [NSString stringWithFormat:@"서브에이전트 %@/%@", task[@"Active"],
                                                                   task[@"Children"]]);
        if ([status isEqual:@"terminal"]) suffix = @"터미널";
        NSString *row = [NSString
            stringWithFormat:@"%@  %@   ·   %@   ·   %@", icon, task[@"Label"], task[@"Stage"], suffix];
        [self add:row to:menu action:@selector(open:)].representedObject = task;
    }
    if ([self.view[@"Tasks"] count] > 0)
        [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Baton 열기" to:menu action:@selector(open:)];
    BOOL alerts = [NSUserDefaults.standardUserDefaults boolForKey:alertsKey];
    [self add:(alerts ? @"작업 알림 끄기" : @"작업 알림 켜기") to:menu action:@selector(toggleAlerts:)];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Baton 종료" to:menu action:@selector(quit:)];
    self.item.menu = menu;
}
- (void)quit:(id)sender {
    [NSApp terminate:nil];
}
- (void)toggleAlerts:(id)sender {
    if ([NSUserDefaults.standardUserDefaults boolForKey:alertsKey]) {
        [NSUserDefaults.standardUserDefaults setBool:NO forKey:alertsKey];
        [self render];
        return;
    }
    if (!NSBundle.mainBundle.bundleIdentifier)
        return;
    [[UNUserNotificationCenter currentNotificationCenter]
        requestAuthorizationWithOptions:UNAuthorizationOptionAlert
                      completionHandler:^(BOOL granted, NSError *error) {
                        dispatch_async(dispatch_get_main_queue(), ^{
                          [NSUserDefaults.standardUserDefaults setBool:granted forKey:alertsKey];
                          if (!granted) {
                              NSAlert *alert = [NSAlert new];
                              alert.messageText = @"Baton 알림을 켤 수 없습니다";
                              alert.informativeText =
                                  @"시스템 설정 → 알림 → Baton에서 알림을 허용한 뒤 다시 켜세요.";
                              [alert runModal];
                          }
                          [self render];
                        });
                      }];
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
    done(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
             withCompletionHandler:(void (^)(void))done {
    dispatch_async(dispatch_get_main_queue(), ^{
      NSMenuItem *item = [NSMenuItem new];
      item.representedObject = response.notification.request.content.userInfo;
      [self open:item];
      done();
    });
}
@end

void batonRender(const char *json) {
    @autoreleasepool {
        NSString *string = [NSString stringWithUTF8String:json];
        dispatch_async(dispatch_get_main_queue(), ^{
          if (!controller)
              controller = [BatonMenu new];
          controller.view =
              [NSJSONSerialization JSONObjectWithData:[string dataUsingEncoding:NSUTF8StringEncoding]
                                              options:0
                                                error:nil];
          [controller render];
        });
    }
}

void batonAlert(const char *project, const char *thread, const char *status) {
    @autoreleasepool {
        if (!NSBundle.mainBundle.bundleIdentifier ||
            ![NSUserDefaults.standardUserDefaults boolForKey:alertsKey])
            return;
        NSDictionary *titles = @{
            @"completed" : @"작업을 완료했습니다",
            @"failed" : @"작업 중 오류가 발생했습니다",
            @"blocked" : @"작업 내용을 확인해 주세요",
            @"paused" : @"다음 단계로 넘어가기 전에 승인이 필요합니다"
        };
        NSString *title = titles[[NSString stringWithUTF8String:status]];
        if (!title)
            return;
        NSString *identifier = [NSString stringWithUTF8String:thread];
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = @"Baton";
        content.body = title;
        content.userInfo = @{@"Project" : [NSString stringWithUTF8String:project], @"Thread" : identifier};
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier
                                                                              content:content
                                                                              trigger:nil];
        [[UNUserNotificationCenter currentNotificationCenter]
            addNotificationRequest:request
             withCompletionHandler:^(NSError *error) {
               if (error)
                   NSLog(@"Baton notification delivery failed (%ld)", (long)error.code);
             }];
    }
}
