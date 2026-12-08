import Constants from "expo-constants";
import { Platform } from "react-native";

export function supportsT4SystemPush(): boolean {
  return Platform.OS === "ios" && Constants.expoConfig?.extra?.t4SystemPushEnabled === true;
}
