import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import type { HomeProjectScope } from "../../home/homeThreadList";
import {
  projectOutsideStrip,
  projectStripLayout,
  PROJECT_STRIP_BRAND_WIDTH,
} from "../../home/project-switcher.logic";
import { ProjectScopeIcon, SWITCHER_ACCENT } from "../../home/ProjectSwitcher";
import { useWorkspaceConnectionStatus } from "../../home/WorkspaceConnectionTitle";

const TOUCH_HEIGHT = 44;

/** T4: the Chats title line. "T4", the first projects of the user's order, then "+". */
export function WorkspaceProjectTitle(props: {
  readonly width: number;
  readonly accessibilityLabel: string;
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string | null) => void;
  readonly onOpenProjects: () => void;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const { visible, icon, gap } = projectStripLayout({
    width: props.width,
    count: props.scopes.length,
  });
  const shown = props.scopes.slice(0, visible);
  const outside = projectOutsideStrip(props.scopes, visible, props.selectedKey);
  // Neighbouring touch areas meet halfway between the icons.
  const cell = { width: icon + gap, height: TOUCH_HEIGHT };
  return (
    <View
      className="flex-row items-center justify-between"
      style={{ width: props.width, height: TOUCH_HEIGHT }}
    >
      <BrandWithStatus
        accessibilityLabel={props.accessibilityLabel}
        onOpenEnvironments={props.onOpenEnvironments}
      />
      <View className="flex-row" style={{ marginRight: -gap / 2 }}>
        {shown.map((scope) => {
          const selected = scope.key === props.selectedKey;
          return (
            <Pressable
              key={scope.key}
              accessibilityRole="button"
              accessibilityLabel={scope.title}
              accessibilityState={{ selected }}
              className="items-center justify-center active:opacity-60"
              style={cell}
              onPress={() => props.onSelect(selected ? null : scope.key)}
            >
              <StripIcon scope={scope} size={icon} selected={selected} />
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={outside?.title ?? gt`All projects`}
          accessibilityState={{ selected: outside !== undefined }}
          className="items-center justify-center active:opacity-60"
          style={cell}
          onPress={props.onOpenProjects}
        >
          {outside ? (
            <StripIcon scope={outside} size={icon} selected />
          ) : (
            <View
              className="items-center justify-center bg-subtle-strong"
              style={{ width: icon, height: icon, borderRadius: icon * 0.28 }}
            >
              <SymbolView
                name="plus"
                size={Math.min(15, Math.round(icon * 0.54))}
                weight="medium"
                tintColorClassName="accent-foreground"
              />
            </View>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function StripIcon(props: {
  readonly scope: HomeProjectScope;
  readonly size: number;
  readonly selected: boolean;
}) {
  return (
    <View>
      <ProjectScopeIcon scope={props.scope} size={props.size} />
      {props.selected ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: -3,
            left: -3,
            right: -3,
            bottom: -3,
            borderRadius: props.size * 0.25 + 3,
            borderWidth: 2,
            borderColor: SWITCHER_ACCENT,
          }}
        />
      ) : null}
    </View>
  );
}

/** The connection status sits under "T4", so it hides neither the title nor the projects. */
function BrandWithStatus(props: {
  readonly accessibilityLabel: string;
  readonly onOpenEnvironments: () => void;
}) {
  const status = useWorkspaceConnectionStatus();
  return (
    <Pressable
      accessibilityRole={status && !status.syncing ? "button" : "header"}
      accessibilityLabel={status?.label ?? props.accessibilityLabel}
      disabled={status === null || status.syncing}
      hitSlop={{ left: 12, right: 6 }}
      onPress={props.onOpenEnvironments}
      className="justify-center"
      style={{ width: PROJECT_STRIP_BRAND_WIDTH, height: TOUCH_HEIGHT }}
    >
      <CompactBrandTitle
        accessibilityLabel={props.accessibilityLabel}
        allowFontScaling={false}
        hideStage
      />
      {status ? (
        <View
          pointerEvents="none"
          className="absolute bottom-0 left-0 right-0 items-center justify-center"
          style={{ height: 13 }}
        >
          {status.syncing ? (
            <SymbolView
              name="arrow.triangle.2.circlepath"
              size={11}
              weight="semibold"
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          ) : status.showsProgress ? (
            <View style={{ transform: [{ scale: 0.6 }] }}>
              <AppActivityIndicator colorClassName="accent-icon-muted" size="small" />
            </View>
          ) : (
            <SymbolView
              name="wifi.slash"
              size={12}
              weight="semibold"
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
          )}
        </View>
      ) : null}
    </Pressable>
  );
}
