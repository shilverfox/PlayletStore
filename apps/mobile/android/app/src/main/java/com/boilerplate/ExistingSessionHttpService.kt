package com.boilerplate

import android.content.Context
import org.foundation.http.NativeHttpSessionService
import org.foundation.session.FoundationSessionHttpService

/** Host composition only: the authorization implementation belongs to NativeSession. */
internal class ExistingSessionHttpService(context: Context) :
    NativeHttpSessionService by FoundationSessionHttpService(context)
