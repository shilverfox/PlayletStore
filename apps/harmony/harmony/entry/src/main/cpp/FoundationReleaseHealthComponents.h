#pragma once
#include "FoundationReleaseHealth.h"
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/imagemanager/ImageManager.h>
#include "FoundationReleaseImageShadowNode.h"
#include "RNOHCorePackage/ComponentInstances/ImageComponentInstance.h"
#include "RNOHCorePackage/ComponentBinders/ImageComponentJSIBinder.h"
#include "RNOHCorePackage/ComponentBinders/ViewComponentJSIBinder.h"
#include "RNOH/arkui/TextNode.h"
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
                                       contextContainer_, "ImageManager")) {}
  void adopt(facebook::react::ShadowNode &node) const override {
    ReleaseImageDescriptor::adopt(node);
    static_cast<facebook::react::FoundationReleaseImageShadowNode &>(node).setImageManager(manager);
  }
};
class ReleaseImage final : public rnoh::ImageComponentInstance {
  std::shared_ptr<Resource> bound;
  bool invalid = false, complete = false;

public:
  explicit ReleaseImage(Context c) : ImageComponentInstance(c) {}
  void onPropsChanged(SharedConcreteProps const &p) override {
    try {
      if (p->sources.size() != 1) {
        if (bound)
          invalid = true;
      } else {
        const std::string prefix = "foundation-release-image-";
        auto next = p->nativeId.compare(0, prefix.size(), prefix) == 0
                        ? resource(p->nativeId.substr(prefix.size()))
                        : nullptr;
        if (!next || next->kind != "image" || next->uri != p->sources[0].uri ||
            (bound && bound != next))
          invalid = true;
        else if (!bound)
          bound = next;
      }
    } catch (...) {
      invalid = true;
    }
    ImageComponentInstance::onPropsChanged(p);
  }
  void onStateChanged(SharedConcreteState const &state) override {
    if (bound && state->getData().getImageSource().uri != bound->uri) {
      invalid = true;
      complete = false;
    }
    ImageComponentInstance::onStateChanged(state);
  }
  void onComplete(float width, float height) override {
    if (!invalid && bound && width > 0 && height > 0 && width <= 16384 && height <= 16384 &&
        width * height <= 8000000)
      complete = true;
    else
      invalid = true;
    ImageComponentInstance::onComplete(width, height);
  }
  void onError(int32_t code) override {
    invalid = true;
    complete = false;
    ImageComponentInstance::onError(code);
  }
  std::shared_ptr<Resource> observed() const { return !invalid && complete ? bound : nullptr; }
};
class ReleaseText final : public rnoh::CppComponentInstance<ReleaseTextShadowNode> {
  rnoh::TextNode node;
  std::shared_ptr<Resource> bound;
  OH_Drawing_FontCollection *collection = nullptr;
  OH_Drawing_TypographyStyle *typography = nullptr;
  OH_Drawing_TextStyle *style = nullptr;
  ArkUI_StyledString *styled = nullptr;
  bool invalid = false;

public:
  explicit ReleaseText(Context c) : CppComponentInstance(c) {}
  ~ReleaseText() override {
    try {
      node.resetTextContentWithStyledString();
      if (styled)
        OH_ArkUI_StyledString_Destroy(styled);
      if (style)
        OH_Drawing_DestroyTextStyle(style);
      if (typography)
        OH_Drawing_DestroyTypographyStyle(typography);
      if (collection)
        OH_Drawing_DestroyFontCollection(collection);
    } catch (...) { /* Keep native-backed storage alive if SDK reset is unknown. */
      if (bound) {
        static auto *tombstones = new std::vector<std::shared_ptr<Resource>>();
        tombstones->push_back(bound);
      }
    }
  }
  rnoh::TextNode &getLocalRootArkUINode() override { return node; }
  void onPropsChanged(SharedConcreteProps const &props) override {
    CppComponentInstance::onPropsChanged(props);
    try {
      const std::string prefix = "foundation-release-font-";
      if (props->nativeId.compare(0, prefix.size(), prefix) != 0) {
        invalid = true;
        return;
      }
      auto next = resource(props->nativeId.substr(prefix.size()));
      if (!next || next->kind != "font" || (bound && bound != next)) {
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
      style = OH_Drawing_CreateTextStyle();
      if (!typography || !style)
        throw std::runtime_error("E_HEALTH_FONT");
      const char *family = bound->family.c_str();
      OH_Drawing_SetTextStyleFontFamilies(style, 1, &family);
      OH_Drawing_SetTextStyleFontSize(style, 24);
      OH_Drawing_SetTextStyleColor(style, 0xff102030);
      styled = OH_ArkUI_StyledString_Create(typography, collection);
      if (!styled)
        throw std::runtime_error("E_HEALTH_FONT");
      OH_ArkUI_StyledString_PushTextStyle(styled, style);
      OH_ArkUI_StyledString_AddText(styled, bound->text.c_str());
      OH_ArkUI_StyledString_PopTextStyle(styled);
      node.setTextContentWithStyledString(styled);
    } catch (...) {
      invalid = true;
    }
  }
  std::shared_ptr<Resource> observed() const { return !invalid && styled ? bound : nullptr; }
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
    if (auto image = std::dynamic_pointer_cast<ReleaseImage>(child)) {
      r = image->observed();
      if (!r || ++images != 1)
        return "";
    }
    if (auto text = std::dynamic_pointer_cast<ReleaseText>(child)) {
      r = text->observed();
      if (!r || ++texts != 1)
        return "";
    }
    if (r) {
      auto dimensions = verify(child);
      if (r->plan != plan || r->module != module)
        return "";
      std::ostringstream s;
      s << child.get() << ":" << child->getLocalRootArkUINode().getArkUINodeHandle() << ":"
        << r->token << ":" << r->sha << ":" << dimensions << ";";
      signature += s.str();
    }
    for (auto &nested : child->getChildren())
      todo.push_back(nested);
  }
  return images == 1 && texts == 1 ? signature : "";
}
} // namespace foundation::release::health
