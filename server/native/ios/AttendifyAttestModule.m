// Objective-C bridging header for AttendifyAttestModule.swift.
// React Native discovers Swift modules via this file.

#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(AttendifyAttest, NSObject)

RCT_EXTERN_METHOD(ensureKey:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(attestKey:(NSString *)nonceHex
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(generateAssertion:(NSString *)payload
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
