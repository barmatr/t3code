#import "VoicePairingCode.h"
#import <dispatch/dispatch.h>

NSString *T4VoicePairingCode(sec_protocol_metadata_t metadata) {
  static const char label[] = "EXPORTER-T4-Voice-Pairing-v1";
  static const uint8_t context[] = "t4-local-voice";
  dispatch_data_t secret = sec_protocol_metadata_create_secret_with_context(
      metadata, sizeof(label) - 1, label, sizeof(context) - 1, context, 32);
  if (!secret) return nil;

  const void *bytes = NULL;
  size_t size = 0;
  __attribute__((objc_precise_lifetime)) dispatch_data_t mapped =
      dispatch_data_create_map(secret, &bytes, &size);
  if (!mapped || size != 32) return nil;

  const uint8_t *code = bytes;
  NSString *result = [NSString stringWithFormat:@"%02X%02X-%02X%02X-%02X%02X",
      code[0], code[1], code[2], code[3], code[4], code[5]];
  return result;
}
