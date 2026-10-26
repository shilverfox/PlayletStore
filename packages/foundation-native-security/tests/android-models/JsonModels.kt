package android.util
// The JVM port uses the real cached Gson streaming parser, not a copied wire parser.
typealias JsonReader=com.google.gson.stream.JsonReader
typealias JsonToken=com.google.gson.stream.JsonToken
