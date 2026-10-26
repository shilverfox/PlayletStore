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

file(GLOB GENERATED_CPP_FILES "${CMAKE_CURRENT_SOURCE_DIR}/generated/*.cpp") # this line is needed by codegen v1
add_library(rnoh_app SHARED
    ${GENERATED_CPP_FILES}
    "./PackageProvider.cpp"
    "./FoundationReleaseRender.cpp"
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
target_link_libraries(rnoh_app PUBLIC rnoh)
target_compile_definitions(rnoh_app PRIVATE FOUNDATION_RELEASE_RNOH_ADAPTER=1)

autolink_libraries(rnoh_app)

target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-boot/src/main/cpp")

target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-session/src/main/cpp")
