cmake_minimum_required(VERSION 3.11)
project(rnapp)

set(RNOH_APP_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
set(NODE_MODULES "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../node_modules")
set(RNOH_CPP_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../oh_modules/@rnoh/react-native-openharmony/src/main/cpp")
set(RNOH_GENERATED_DIR "${CMAKE_CURRENT_SOURCE_DIR}/generated")
set(LOG_VERBOSITY_LEVEL 1)
set(CMAKE_ASM_FLAGS "-Wno-error=unused-command-line-argument -Qunused-arguments")
set(CMAKE_CXX_FLAGS "-fstack-protector-strong -Wl,-z,relro,-z,now,-z,noexecstack -s -fPIE -pie")
set(WITH_HITRACE_SYSTRACE ON)
set(WITH_HITRACE_REACT_MARKER ON)
set(OH_MODULES_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../oh_modules") # required by 'autolink_libraries'

add_subdirectory("${RNOH_CPP_DIR}" ./rn)

include("${CMAKE_CURRENT_SOURCE_DIR}/autolinking.cmake")

# Reuse the locked upstream Image shadow/state implementation with an independent
# component identity. Generate into the build tree; never fork the ImageManager
# algorithm or override the core package's existing Image registration.
set(FOUNDATION_IMAGE_UPSTREAM "${RNOH_CPP_DIR}/third-party/rn/ReactCommon/react/renderer/components/image")
file(READ "${FOUNDATION_IMAGE_UPSTREAM}/ImageShadowNode.h" FOUNDATION_IMAGE_HEADER)
file(READ "${FOUNDATION_IMAGE_UPSTREAM}/ImageShadowNode.cpp" FOUNDATION_IMAGE_SOURCE)
foreach(PART HEADER SOURCE)
  string(REPLACE "ImageShadowNode" "FoundationReleaseImageShadowNode" FOUNDATION_IMAGE_${PART} "${FOUNDATION_IMAGE_${PART}}")
  string(REPLACE "ImageComponentName" "FoundationReleaseImageName" FOUNDATION_IMAGE_${PART} "${FOUNDATION_IMAGE_${PART}}")
endforeach()
string(REPLACE "<react/renderer/components/image/FoundationReleaseImageShadowNode.h>" "\"FoundationReleaseImageShadowNode.h\"" FOUNDATION_IMAGE_SOURCE "${FOUNDATION_IMAGE_SOURCE}")
string(REPLACE "FoundationReleaseImageName[] = \"Image\"" "FoundationReleaseImageName[] = \"FoundationReleaseImage\"" FOUNDATION_IMAGE_SOURCE "${FOUNDATION_IMAGE_SOURCE}")
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/FoundationReleaseImageShadowNode.h" "${FOUNDATION_IMAGE_HEADER}")
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/FoundationReleaseImageShadowNode.cpp" "${FOUNDATION_IMAGE_SOURCE}")
add_library(foundation_release_health SHARED FoundationReleaseHealth.cpp)
# Keep this independently imported NAPI library free of RNOH dependencies.
# Importing it must not relocate the renderer before librnoh_app is loaded.
target_link_libraries(foundation_release_health PRIVATE folly libace_napi.z.so libohcrypto.so)
target_include_directories(foundation_release_health PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")

file(GLOB GENERATED_CPP_FILES "${CMAKE_CURRENT_SOURCE_DIR}/generated/*.cpp") # this line is needed by codegen v1
add_library(rnoh_app SHARED
    ${GENERATED_CPP_FILES}
    "./PackageProvider.cpp"
    "./FoundationReleaseRender.cpp"
    "${CMAKE_CURRENT_BINARY_DIR}/FoundationReleaseImageShadowNode.cpp"
    "${RNOH_CPP_DIR}/RNOHAppNapiBridge.cpp"
)
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/connectivity/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-image/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-http/include")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-files/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-app-info/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-lifecycle/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-security/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-permissions/src/main/cpp")
target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-app-store/src/main/cpp")
target_link_libraries(rnoh_app PUBLIC rnoh foundation_release_health libnative_drawing.so)
target_include_directories(rnoh_app PRIVATE "${CMAKE_CURRENT_BINARY_DIR}" "${FOUNDATION_IMAGE_UPSTREAM}")
target_compile_definitions(rnoh_app PRIVATE FOUNDATION_RELEASE_RNOH_ADAPTER=1)

autolink_libraries(rnoh_app)

target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-boot/src/main/cpp")

target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-session/src/main/cpp")
