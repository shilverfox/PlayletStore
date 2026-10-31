package android.app

import android.content.Intent

open class Activity {
  fun finishActivity(code: Int) {}

  fun startActivityForResult(intent: Intent, code: Int) {}

  companion object {
    const val RESULT_OK = -1
  }
}
