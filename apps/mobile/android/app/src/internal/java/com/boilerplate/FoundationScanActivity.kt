package com.boilerplate
import org.foundation.permissions.FoundationPermissionBroker

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.lang.ref.WeakReference
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class FoundationScanActivity:ComponentActivity(){
 companion object {
   private val activities=ConcurrentHashMap<String,WeakReference<FoundationScanActivity>>()
   private val pending=ConcurrentHashMap.newKeySet<String>()
   fun prepare(id:String){pending.add(id)}
   fun cancel(id:String){pending.remove(id);activities[id]?.get()?.let{activity->activity.runOnUiThread{activity.end("E_CANCELLED")}}}
 }
 private val terminal=AtomicBoolean(false)
 private val analyzerExecutor=Executors.newSingleThreadExecutor()
 private var requestId=""
 private var askingPermission=false
 private var provider:ProcessCameraProvider?=null
 private var analysis:ImageAnalysis?=null
 private var preview:Preview?=null
 private lateinit var previewView:PreviewView
 override fun onCreate(savedInstanceState:Bundle?){
   super.onCreate(savedInstanceState);requestId=intent.getStringExtra("requestId")?:""
   if(!BuildConfig.FOUNDATION_INTERNAL_HOST){end("E_NOT_INTERNAL");return}
   if(requestId.isEmpty()||savedInstanceState!=null||!pending.remove(requestId)){end("E_CANCELLED");return}
   activities[requestId]=WeakReference(this)
   val layout=FrameLayout(this)
   previewView=PreviewView(this).apply { implementationMode=PreviewView.ImplementationMode.COMPATIBLE }
   layout.addView(previewView,FrameLayout.LayoutParams(-1,-1))
   layout.addView(TextView(this).apply{text="Scan an internal debug QR code";setTextColor(Color.WHITE);setBackgroundColor(Color.BLACK);textSize=18f;gravity=Gravity.CENTER},FrameLayout.LayoutParams(-1,72).apply{gravity=Gravity.TOP})
   layout.addView(Button(this).apply{text="Cancel";setOnClickListener{end("E_CANCELLED")}},FrameLayout.LayoutParams(-1,120).apply{gravity=Gravity.BOTTOM})
   setContentView(layout)
   onBackPressedDispatcher.addCallback(this,object:OnBackPressedCallback(true){override fun handleOnBackPressed(){end("E_CANCELLED")}})
   askingPermission=true
   FoundationPermissionBroker.request(this){error->askingPermission=false;if(!terminal.get()){if(error==null)startCamera()else end(error)}}
 }
 override fun onRequestPermissionsResult(requestCode:Int,permissions:Array<out String>,grantResults:IntArray){
   super.onRequestPermissionsResult(requestCode,permissions,grantResults)
   FoundationPermissionBroker.complete(this,requestCode)
 }
 private fun startCamera(){
   if(terminal.get())return
   val future=ProcessCameraProvider.getInstance(this)
   future.addListener({
     if(terminal.get())return@addListener
     try {
       val camera=future.get();provider=camera
       val selector=if(camera.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA))CameraSelector.DEFAULT_BACK_CAMERA else if(camera.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA))CameraSelector.DEFAULT_FRONT_CAMERA else{end("E_NO_CAMERA");return@addListener}
       val p=Preview.Builder().build();preview=p;p.setSurfaceProvider(previewView.surfaceProvider)
       val a=ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build();analysis=a
       val reader=MultiFormatReader().apply{setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),DecodeHintType.CHARACTER_SET to "UTF-8",DecodeHintType.TRY_HARDER to true))}
       a.setAnalyzer(analyzerExecutor){image->analyze(image,reader)}
       camera.bindToLifecycle(this,selector,p,a)
     }catch(_:SecurityException){end("E_PERMISSION_DENIED")}catch(_:Exception){end("E_SCAN")}
   },ContextCompat.getMainExecutor(this))
 }
 private fun analyze(image:ImageProxy,reader:MultiFormatReader){
   try {
     if(terminal.get())return
     val crop=image.cropRect;val width=crop.width();val height=crop.height()
     if(width<=0||height<=0||width.toLong()*height>16*1024*1024)return
     val plane=image.planes.firstOrNull()?:return;val buffer=plane.buffer.duplicate();val origin=buffer.position();val bytes=ByteArray(width*height)
     for(row in 0 until height)for(column in 0 until width){val index=origin+(crop.top+row)*plane.rowStride+(crop.left+column)*plane.pixelStride;if(index>=buffer.limit())return;bytes[row*width+column]=buffer.get(index)}
     val source=PlanarYUVLuminanceSource(bytes,width,height,0,0,width,height,false)
     val decoded=reader.decodeWithState(BinaryBitmap(HybridBinarizer(source)))
     val text=decoded.text
     if(decoded.barcodeFormat==BarcodeFormat.QR_CODE&&text!=null&&text.isNotEmpty()&&text.length<=16384)runOnUiThread{end(null,text)}
   }catch(_:com.google.zxing.ReaderException){/* No QR in this frame; continue camera analysis. */}
   catch(_:Exception){runOnUiThread{end("E_SCAN")}}
   finally{reader.reset();image.close()}
 }
 private fun end(code:String?,text:String?=null){
   if(!terminal.compareAndSet(false,true))return
   analysis?.clearAnalyzer();provider?.let{camera->preview?.let{camera.unbind(it)};analysis?.let{camera.unbind(it)}}
   val result=Intent().putExtra("requestId",requestId)
   if(code==null){result.putExtra("qr",text);setResult(Activity.RESULT_OK,result)}else{result.putExtra("errorCode",code);setResult(Activity.RESULT_CANCELED,result)}
   finish()
 }
 override fun onStop(){super.onStop();if(!isChangingConfigurations&&!isFinishing&&!askingPermission)end("E_BACKGROUND")}
 override fun onDestroy(){if(!terminal.get())end("E_CANCELLED");activities.remove(requestId);analyzerExecutor.shutdown();super.onDestroy()}
}
