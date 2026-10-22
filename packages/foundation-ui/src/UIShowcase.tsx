import { useState } from "react";
import type { ReactElement } from "react";
import { Image, Text, View } from "react-native";
import sampleImage from "../assets/foundation-sample.png";
import {
  UIButton,
  UIDialog,
  UIField,
  UIForm,
  UINotice,
  UIScreen,
  UIText,
} from "./components.tsx";
import { UIPagedList, useUIPaging } from "./paging.tsx";
import type { UIPage } from "./paging.tsx";
import { useFoundationUI } from "./theme.tsx";

export type UIShowcaseItem = Readonly<{ id: string; label: string }>;
const itemKey = (item: UIShowcaseItem) => item.id;
/** A real component caller for host integration. The caller supplies the actual
 * page/submit ports and translations. No synthetic API or health acknowledgement. */
export function UIShowcase(props: Parameters<typeof UIShowcaseBody>[0]) {
  return <UIShowcaseBody key={props.queryKey} {...props} />;
}
function UIShowcaseBody({
  queryKey,
  loadPage,
  onSubmit,
  onError,
  registeredFontFamily,
  header,
  labels = {
    title: "Shared UI",
    name: "Name",
    submit: "Submit",
    openDialog: "Show notice",
    required: "Enter a name.",
    dialogTitle: "Notice",
    dialogBody: "This dialog supports large text.",
    submitted: "Submitted",
    items: "Items",
    fontPending: "Custom font registration pending",
  },
}: {
  queryKey: string;
  loadPage: (
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<UIPage<UIShowcaseItem>>;
  onSubmit: (
    values: Readonly<{ name: string }>,
    signal: AbortSignal,
  ) => void | Promise<void>;
  onError?: (error: unknown) => void;
  registeredFontFamily?: string;
  header?: ReactElement;
  labels?: Readonly<{
    title: string;
    name: string;
    submit: string;
    openDialog: string;
    required: string;
    dialogTitle: string;
    dialogBody: string;
    submitted: string;
    items: string;
    fontPending: string;
  }>;
}) {
  const [values, setValues] = useState({ name: "" }),
    [open, setOpen] = useState(false),
    [submitted, setSubmitted] = useState(false),
    { tokens, direction } = useFoundationUI(),
    paging = useUIPaging({ queryKey, loadPage, itemKey, onError });
  return (
    <UIScreen scroll={false}>
      <UIPagedList
        paging={paging}
        itemKey={itemKey}
        label={labels.items}
        renderItem={(item) => <UIText>{item.label}</UIText>}
        header={
          <View style={{ gap: tokens.space }}>
            {header}
            <UIText role="header">{labels.title}</UIText>
            <View
              style={{
                flexDirection: "row",
                gap: tokens.space,
                alignItems: "center",
              }}
            >
              <Image
                source={sampleImage}
                accessible={false}
                style={{ width: 24, height: 24 }}
              />
              <Text
                allowFontScaling
                style={{
                  color: tokens.color.text,
                  fontSize: 24,
                  writingDirection: direction,
                  fontFamily: registeredFontFamily,
                }}
              >
                {registeredFontFamily
                  ? "Foundation ABC 012345"
                  : labels.fontPending}
              </Text>
            </View>
            <UIForm
              formKey={queryKey}
              values={values}
              onChange={setValues}
              onError={onError}
              submitLabel={labels.submit}
              validate={(value) =>
                value.name.trim() ? {} : { name: labels.required }
              }
              onSubmit={async (value, signal) => {
                await onSubmit(value, signal);
                if (!signal.aborted) setSubmitted(true);
              }}
            >
              {(form) => (
                <UIField
                  label={labels.name}
                  value={form.values.name}
                  error={form.errors.name}
                  disabled={form.busy}
                  onChangeText={(value) => {
                    setSubmitted(false);
                    form.change("name", value);
                  }}
                />
              )}
            </UIForm>
            {submitted ? <UINotice message={labels.submitted} /> : null}
            <UIButton
              label={labels.openDialog}
              onPress={() => {
                setOpen(true);
              }}
            />
          </View>
        }
      />
      <UIDialog
        visible={open}
        title={labels.dialogTitle}
        onClose={() => {
          setOpen(false);
        }}
      >
        <UIText>{labels.dialogBody}</UIText>
      </UIDialog>
    </UIScreen>
  );
}
