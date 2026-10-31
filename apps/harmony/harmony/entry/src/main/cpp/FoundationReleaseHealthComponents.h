#pragma once
#include "FoundationReleaseHealth.h"
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/imagemanager/ImageManager.h>
#include "FoundationReleaseImageShadowNode.h"
#include "RNOHCorePackage/ComponentInstances/ImageComponentInstance.h"
#include "RNOHCorePackage/ComponentBinders/ImageComponentJSIBinder.h"
#include "RNOHCorePackage/ComponentBinders/ViewComponentJSIBinder.h"
#include "RNOH/arkui/TextNode.h"
#include "RNOH/arkui/NativeNodeApi.h"
#include <cmath>
#include <glog/logging.h>
#if defined(FOUNDATION_NATIVE_HEALTH_QUALIFICATION_DIAGNOSTICS)
#define FOUNDATION_HEALTH_TRACE(message) LOG(INFO) << message
#else
#define FOUNDATION_HEALTH_TRACE(message)                                                           \
  do {                                                                                             \
  } while (false)
#endif
#include <native_drawing/drawing_font_collection.h>
#include <native_drawing/drawing_register_font.h>
#include <native_drawing/drawing_text_typography.h>
#include <arkui/styled_string.h>
#include <sstream>
#include <set>
namespace foundation::release::health {
inline constexpr char ReleaseTextName[] = "FoundationReleaseText";
using ReleaseTextShadowNode = facebook::react::ConcreteViewShadowNode<ReleaseTextName>;
using ReleaseTextDescriptor = facebook::react::ConcreteComponentDescriptor<ReleaseTextShadowNode>;
using ReleaseImageDescriptor =
    facebook::react::ConcreteComponentDescriptor<facebook::react::FoundationReleaseImageShadowNode>;
// The renamed upstream shadow uses the same real ImageManager/state algorithm.
class ReleaseImageDescriptorWithManager final : public ReleaseImageDescriptor {
  std::shared_ptr<facebook::react::ImageManager> manager;

public:
  explicit ReleaseImageDescriptorWithManager(
      const facebook::react::ComponentDescriptorParameters &p)
      : ReleaseImageDescriptor(p), manager(getManagerByName<facebook::react::ImageManager>(
                                       contextContainer_, "ImageManager")) {
  }
  void adopt(facebook::react::ShadowNode &node) const override {
    ReleaseImageDescriptor::adopt(node);
    static_cast<facebook::react::FoundationReleaseImageShadowNode &>(node).setImageManager(manager);
  }
};
class ReleaseImage final : public rnoh::ImageComponentInstance {
  std::shared_ptr<Resource> bound;
  bool invalid = false, complete = false, sourceMatched = false;
  std::string stateUri;

public:
  explicit ReleaseImage(Context c) : ImageComponentInstance(c) {
  }
  void onPropsChanged(SharedConcreteProps const &p) override {
    FOUNDATION_HEALTH_TRACE("Native release image props idLength="
                            << p->nativeId.size() << " sources=" << p->sources.size());
    try {
      if (p->sources.size() != 1) {
        if (bound)
          invalid = true;
      } else {
        const std::string prefix = "foundation-release-image-";
        auto next = p->nativeId.compare(0, prefix.size(), prefix) == 0
                        ? resource(p->nativeId.substr(prefix.size()))
                        : nullptr;
        if (!next) {
          if (bound)
            invalid = true;
        } else if (next->kind != "image" || next->uri != p->sources[0].uri ||
                   (bound && bound != next))
          invalid = true;
        else if (!bound)
          bound = next;
      }
    } catch (...) {
      invalid = true;
    }
    if (bound && !stateUri.empty()) {
      if (stateUri == bound->uri)
        sourceMatched = true;
      else {
        invalid = true;
        complete = false;
      }
    }
    ImageComponentInstance::onPropsChanged(p);
  }
  void onStateChanged(SharedConcreteState const &state) override {
    FOUNDATION_HEALTH_TRACE("Native release image state bound="
                            << bool(bound)
                            << " sourceLength=" << state->getData().getImageSource().uri.size());
    stateUri = state->getData().getImageSource().uri;
    if (bound) {
      const auto &uri = stateUri;
      if (uri == bound->uri)
        sourceMatched = true;
      else if (!uri.empty() || sourceMatched) {
        invalid = true;
        complete = false;
        LOG(ERROR) << "Native release image state rejected";
      }
    }
    ImageComponentInstance::onStateChanged(state);
  }
  void onComplete(float width, float height) override {
    if (!invalid && bound && sourceMatched && width > 0 && height > 0 && width <= 16384 &&
        height <= 16384 && width * height <= 8000000)
      complete = true;
    else
      invalid = true;
    FOUNDATION_HEALTH_TRACE("Native release image completion accepted="
                            << (!invalid && complete) << " bound=" << bool(bound)
                            << " sourceMatched=" << sourceMatched << " size=" << width << "x"
                            << height);
    ImageComponentInstance::onComplete(width, height);
  }
  void onError(int32_t code) override {
    invalid = true;
    complete = false;
    ImageComponentInstance::onError(code);
  }
  std::shared_ptr<Resource> observed() const {
    return !invalid && complete ? bound : nullptr;
  }
};
class ReleaseText final : public rnoh::CppComponentInstance<ReleaseTextShadowNode> {
  rnoh::TextNode node;
  std::shared_ptr<Resource> bound;
  OH_Drawing_FontCollection *collection = nullptr;
  OH_Drawing_TypographyStyle *typography = nullptr;
  OH_Drawing_TextStyle *style = nullptr;
  ArkUI_StyledString *styled = nullptr;
  OH_Drawing_Typography *shaped = nullptr;
  bool invalid = false, submitted = false, presentationObserved = false;
  uint64_t presentationSequence = 0;
  void clearText() {
    submitted = false;
    presentationObserved = false;
    if (styled && rnoh::NativeNodeApi::getInstance()->resetAttribute(
                      node.getArkUINodeHandle(), NODE_TEXT_CONTENT_WITH_STYLED_STRING) != 0)
      throw std::runtime_error("E_HEALTH_TEXT_RESET");
    if (shaped) {
      OH_Drawing_DestroyTypography(shaped);
      shaped = nullptr;
    }
    if (styled) {
      OH_ArkUI_StyledString_Destroy(styled);
      styled = nullptr;
    }
    if (style) {
      OH_Drawing_DestroyTextStyle(style);
      style = nullptr;
    }
  }
  void rebuild(const facebook::react::LayoutMetrics &metrics) {
    if (!bound || invalid)
      return;
    const double scale = metrics.pointScaleFactor, width = metrics.frame.size.width * scale;
    if (!std::isfinite(width) || width <= 0)
      return;
    if (!std::isfinite(scale) || scale <= 0 || scale > 8 || width > 16384)
      throw std::runtime_error("E_HEALTH_TEXT_LAYOUT");
    clearText();
    style = OH_Drawing_CreateTextStyle();
    if (!style)
      throw std::runtime_error("E_HEALTH_FONT");
    const char *family = bound->family.c_str();
    OH_Drawing_SetTextStyleFontFamilies(style, 1, &family);
    OH_Drawing_SetTextStyleFontSize(style, 24 * scale);
    OH_Drawing_SetTextStyleColor(style, 0xff102030);
    styled = OH_ArkUI_StyledString_Create(typography, collection);
    if (!styled)
      throw std::runtime_error("E_HEALTH_FONT");
    OH_ArkUI_StyledString_PushTextStyle(styled, style);
    OH_ArkUI_StyledString_AddText(styled, bound->text.c_str());
    OH_ArkUI_StyledString_PopTextStyle(styled);
    shaped = OH_ArkUI_StyledString_CreateTypography(styled);
    if (!shaped)
      throw std::runtime_error("E_HEALTH_TEXT_SHAPE");
    OH_Drawing_TypographyLayout(shaped, width);
    const auto height = OH_Drawing_TypographyGetHeight(shaped),
               longest = OH_Drawing_TypographyGetLongestLine(shaped);
    if (!OH_Drawing_TypographyGetLineCount(shaped) || !std::isfinite(height) ||
        !std::isfinite(longest) || height <= 0 || longest <= 0 || height > 16384 ||
        longest > width + 1)
      throw std::runtime_error("E_HEALTH_TEXT_GLYPHS");
    ArkUI_AttributeItem item = {.object = styled};
    if (rnoh::NativeNodeApi::getInstance()->setAttribute(
            node.getArkUINodeHandle(), NODE_TEXT_CONTENT_WITH_STYLED_STRING, &item) != 0)
      throw std::runtime_error("E_HEALTH_TEXT_SUBMIT");
    if (presentationSequence == UINT64_MAX)
      throw std::runtime_error("E_HEALTH_TEXT_SEQUENCE");
    ++presentationSequence;
    submitted = true;
    node.markDirty();
    FOUNDATION_HEALTH_TRACE("Native release text submitted glyphWidth=" << longest
                                                                        << " height=" << height);
  }

public:
  explicit ReleaseText(Context c) : CppComponentInstance(c) {
  }
  ~ReleaseText() override {
    try {
      clearText();
      if (typography)
        OH_Drawing_DestroyTypographyStyle(typography);
      if (collection)
        OH_Drawing_DestroyFontCollection(collection);
    } catch (...) {
      if (bound) {
        static auto *tombstones = new std::vector<std::shared_ptr<Resource>>();
        tombstones->push_back(bound);
      }
    }
  }
  rnoh::TextNode &getLocalRootArkUINode() override {
    return node;
  }
  void onLayoutChanged(const facebook::react::LayoutMetrics &metrics) override {
    FOUNDATION_HEALTH_TRACE("Native release text layout bound="
                            << bool(bound) << " width=" << metrics.frame.size.width
                            << " scale=" << metrics.pointScaleFactor);
    CppComponentInstance::onLayoutChanged(metrics);
    try {
      rebuild(metrics);
    } catch (const std::exception &e) {
      invalid = true;
      LOG(ERROR) << "Native release text rejected: " << e.what();
    }
  }
  void onPropsChanged(SharedConcreteProps const &props) override {
    FOUNDATION_HEALTH_TRACE("Native release text props idLength=" << props->nativeId.size());
    CppComponentInstance::onPropsChanged(props);
    try {
      const std::string prefix = "foundation-release-font-";
      if (props->nativeId.compare(0, prefix.size(), prefix) != 0) {
        if (bound)
          invalid = true;
        return;
      }
      auto next = resource(props->nativeId.substr(prefix.size()));
      if (!next) {
        if (bound)
          invalid = true;
        return;
      }
      if (next->kind != "font" || (bound && bound != next)) {
        invalid = true;
        return;
      }
      if (bound)
        return;
      bound = next;
      collection = OH_Drawing_CreateFontCollection();
      if (!collection)
        throw std::runtime_error("E_HEALTH_FONT");
      OH_Drawing_DisableFontCollectionSystemFont(collection);
      if (OH_Drawing_RegisterFontBuffer(collection, bound->family.c_str(), bound->bytes.data(),
                                        bound->bytes.size()) != 0)
        throw std::runtime_error("E_HEALTH_FONT");
      typography = OH_Drawing_CreateTypographyStyle();
      if (!typography)
        throw std::runtime_error("E_HEALTH_FONT");
      rebuild(m_layoutMetrics);
    } catch (const std::exception &e) {
      invalid = true;
      LOG(ERROR) << "Native release text rejected: " << e.what();
    }
  }
  std::shared_ptr<Resource> observed() {
    if (invalid || !styled || !shaped || !submitted)
      return nullptr;
    // API23 does not return this attribute. Reassert each new presentation
    // once using the exclusive native owner, then bind its sequence into the
    // registry fingerprint. Repeated observations never resubmit or reuse a
    // pre-submission draw: the registry waits for a later actual root callback.
    if (!presentationObserved) {
      ArkUI_AttributeItem item = {.object = styled};
      if (rnoh::NativeNodeApi::getInstance()->setAttribute(
              node.getArkUINodeHandle(), NODE_TEXT_CONTENT_WITH_STYLED_STRING, &item) != 0 ||
          presentationSequence == UINT64_MAX) {
        invalid = true;
        submitted = false;
        return nullptr;
      }
      ++presentationSequence;
      presentationObserved = true;
      node.markDirty();
    }
    return bound;
  }
  std::string presentation() const {
    std::ostringstream s;
    s << styled << ":" << shaped << ":" << presentationSequence;
    return s.str();
  }
};
// This bounded compiled predicate proves the first-party module card's owned
// native resource tree, not arbitrary business meaning or GPU pixel presentation.
inline std::string inspectCard(
    const std::shared_ptr<rnoh::ComponentInstance> &root, const std::string &plan,
    const std::string &module,
    const std::function<std::string(const std::shared_ptr<rnoh::ComponentInstance> &)> &verify) {
  std::vector<std::shared_ptr<rnoh::ComponentInstance>> todo{root};
  std::set<const void *> seen;
  std::string signature;
  unsigned images = 0, texts = 0;
  while (!todo.empty()) {
    auto child = todo.back();
    todo.pop_back();
    if (!child || !seen.insert(child.get()).second || seen.size() > 512)
      return "";
    std::shared_ptr<Resource> r;
    std::string presentation;
    if (auto image = std::dynamic_pointer_cast<ReleaseImage>(child)) {
      r = image->observed();
      if (!r || ++images != 1)
        return "";
    }
    if (auto text = std::dynamic_pointer_cast<ReleaseText>(child)) {
      r = text->observed();
      presentation = text->presentation();
      if (!r || ++texts != 1)
        return "";
    }
    if (r) {
      auto dimensions = verify(child);
      if (r->plan != plan || r->module != module)
        return "";
      std::ostringstream s;
      s << child.get() << ":" << child->getLocalRootArkUINode().getArkUINodeHandle() << ":"
        << r->token << ":" << r->sha << ":" << presentation << ":" << dimensions << ";";
      signature += s.str();
    }
    for (auto &nested : child->getChildren())
      todo.push_back(nested);
  }
  return images == 1 && texts == 1 ? signature : "";
}
} // namespace foundation::release::health
