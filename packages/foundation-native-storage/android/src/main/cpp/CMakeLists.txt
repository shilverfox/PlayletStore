cmake_minimum_required(VERSION 3.22.1)
project(foundation_storage LANGUAGES CXX)
add_library(foundation_storage SHARED FoundationFileTransactions.cpp)
target_compile_features(foundation_storage PRIVATE cxx_std_17)
