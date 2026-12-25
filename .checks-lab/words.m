// Lets WebKit itself exchange the words of a page, as Safari's translation does, with words made up here, and then lets React go on in it.
// words <folder with index.html>: prints one line of JSON for each look at the page.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// WebKit's private interface for it (Source/WebKit/UIProcess/API/Cocoa/_WKTextManipulation*.h, WKWebViewPrivate.h).
@interface _WKTextManipulationToken : NSObject
@property (nonatomic, copy) NSString *identifier;
@property (nonatomic, copy) NSString *content;
@property (nonatomic, getter=isExcluded) BOOL excluded;
@end
@interface _WKTextManipulationItem : NSObject
- (instancetype)initWithIdentifier:(NSString *)identifier tokens:(NSArray<_WKTextManipulationToken *> *)tokens;
@property (nonatomic, readonly, copy) NSString *identifier;
@property (nonatomic, readonly, copy) NSArray<_WKTextManipulationToken *> *tokens;
@end
@interface WKWebView (Words)
- (void)_setTextManipulationDelegate:(id)delegate;
- (void)_startTextManipulationsWithConfiguration:(id)configuration completion:(void (^)(void))completion;
- (void)_completeTextManipulationForItems:(NSArray *)items completion:(void (^)(NSArray<NSError *> *errors))completion;
@end

@interface Finder2 : NSObject
@property (nonatomic, strong) NSMutableArray<_WKTextManipulationItem *> *items;
@end
@implementation Finder2
- (void)_webView:(WKWebView *)webView didFindTextManipulationItems:(NSArray *)items { [self.items addObjectsFromArray:items]; }
@end

static void waitUntil(BOOL (^done)(void), double seconds) {
  NSDate *end = [NSDate dateWithTimeIntervalSinceNow:seconds];
  while (!done() && [end timeIntervalSinceNow] > 0) [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
}
static void rest(double seconds) { waitUntil(^{ return NO; }, seconds); }
static NSString *run(WKWebView *view, NSString *script) {
  __block BOOL back = NO; __block NSString *said = nil;
  [view evaluateJavaScript:script completionHandler:^(id result, NSError *error) { said = error ? [NSString stringWithFormat:@"FAULT %@", error] : [NSString stringWithFormat:@"%@", result]; back = YES; }];
  waitUntil(^{ return back; }, 10);
  return said ?: @"FAULT no answer";
}
static _WKTextManipulationToken *token(NSString *identifier, NSString *content, BOOL excluded) {
  _WKTextManipulationToken *made = [[NSClassFromString(@"_WKTextManipulationToken") alloc] init];
  made.identifier = identifier; made.content = content; made.excluded = excluded;
  return made;
}
/** Made-up words for one paragraph: the same words in marks, part for part; or the parts the other way round; or all of them in one. */
static NSArray<_WKTextManipulationToken *> *translated(NSArray<_WKTextManipulationToken *> *tokens, NSString *way) {
  NSMutableArray<_WKTextManipulationToken *> *made = [NSMutableArray array];
  if ([way isEqual:@"one"]) {
    NSMutableString *all = [NSMutableString string]; _WKTextManipulationToken *first = nil;
    for (_WKTextManipulationToken *each in tokens) { if (each.excluded) continue; if (!first) first = each; [all appendString:each.content ?: @""]; }
    BOOL said = NO;
    for (_WKTextManipulationToken *each in tokens) {
      if (each.excluded) { [made addObject:token(each.identifier, each.content, YES)]; continue; }
      if (!said) { [made addObject:token(first.identifier, [NSString stringWithFormat:@"\u2039%@\u203a", all], NO)]; said = YES; }
    }
    return made;
  }
  for (_WKTextManipulationToken *each in tokens) [made addObject:each.excluded ? token(each.identifier, each.content, YES) : token(each.identifier, [NSString stringWithFormat:@"\u2039%@\u203a", each.content ?: @""], NO)];
  return [way isEqual:@"turned"] ? [[made reverseObjectEnumerator] allObjects] : made;
}
/** Translates whatever the page has offered since the last time. Says how many paragraphs, how many of them of several parts, and how many WebKit refused. */
static NSString *translate(WKWebView *view, Finder2 *finder, NSString *way) {
  NSArray<_WKTextManipulationItem *> *offered = [finder.items copy]; [finder.items removeAllObjects];
  NSMutableArray *answers = [NSMutableArray array]; NSUInteger several = 0;
  for (_WKTextManipulationItem *item in offered) {
    if (item.tokens.count > 1) several++;
    _WKTextManipulationItem *answer = [[NSClassFromString(@"_WKTextManipulationItem") alloc] initWithIdentifier:item.identifier tokens:translated(item.tokens, way)];
    [answers addObject:answer];
  }
  __block NSArray *refused = nil;
  [view _completeTextManipulationForItems:answers completion:^(NSArray<NSError *> *errors) { refused = errors ?: @[]; }];
  waitUntil(^{ return (BOOL)(refused != nil); }, 10);
  rest(0.15);
  return [NSString stringWithFormat:@"{\"offered\":%lu,\"several\":%lu,\"refused\":%ld}", (unsigned long)offered.count, (unsigned long)several, refused ? (long)refused.count : -1L];
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    setvbuf(stdout, NULL, _IOLBF, 0);
    NSURL *folder = [[NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES] absoluteURL];
    printf("WEBKIT %s\n", [[[NSBundle bundleForClass:[WKWebView class]] objectForInfoDictionaryKey:@"CFBundleVersion"] UTF8String]);
    int most = argc > 2 ? atoi(argv[2]) : 12;
    for (NSString *guard in @[@"new", @"old", @"none"]) for (NSString *way in @[@"same", @"turned", @"one"]) {
      int rounds = [guard isEqual:@"new"] ? most : 12;
      WKWebView *view = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 900, 900)];
      NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(40, 40, 900, 900) styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
      window.releasedWhenClosed = NO; window.contentView = view; [window orderFrontRegardless];
      Finder2 *finder = [Finder2 new]; finder.items = [NSMutableArray array];
      NSURLComponents *address = [NSURLComponents componentsWithURL:[folder URLByAppendingPathComponent:@"index.html"] resolvingAgainstBaseURL:YES];
      address.query = [NSString stringWithFormat:@"guard=%@", guard];
      [view loadFileURL:address.URL allowingReadAccessToURL:folder];
      waitUntil(^{ return [view.title isEqual:@"drawn"]; }, 15);
      [view _setTextManipulationDelegate:finder];
      __block BOOL begun = NO;
      [view _startTextManipulationsWithConfiguration:nil completion:^{ begun = YES; }];
      waitUntil(^{ return begun; }, 10); rest(0.3);
      printf("LOOK {\"way\":\"%s\",\"at\":0,\"when\":\"translated\",\"translation\":%s,\"look\":%s}\n", way.UTF8String, translate(view, finder, way).UTF8String, run(view, @"said()").UTF8String);
      for (int at = 1; at <= rounds; at++) {
        run(view, @"type()"); run(view, [NSString stringWithFormat:@"step(%d)", at]); rest(0.05);
        NSString *drawn = run(view, @"said()"); rest(0.35);
        printf("LOOK {\"way\":\"%s\",\"at\":%d,\"when\":\"drawn\",\"look\":%s}\n", way.UTF8String, at, drawn.UTF8String);
        // Every third time React comes back before the browser has translated what is new.
        if (at % 3 == 2) continue;
        printf("LOOK {\"way\":\"%s\",\"at\":%d,\"when\":\"translated again\",\"translation\":%s,\"look\":%s}\n", way.UTF8String, at, translate(view, finder, way).UTF8String, run(view, @"said()").UTF8String);
      }
      [window close];
    }
  }
  return 0;
}
