package android.content
import android.content.pm.PackageManager
object NativeOs {var granted=false;var camera=true;var requested=0;var settings=0;var settingsFail=false;var requestFail=false;var onSettings:(()->Unit)?=null;val preferences=mutableMapOf<String,SharedPreferences>()}
open class Context {val packageName="org.example.permissionfixture";val packageManager=PackageManager();fun checkSelfPermission(permission:String)=if(NativeOs.granted)PackageManager.PERMISSION_GRANTED else -1;fun getSharedPreferences(name:String,mode:Int)=NativeOs.preferences.getOrPut(name){SharedPreferences()}}
class SharedPreferences {val data=mutableMapOf<String,Boolean>();var commits=0;fun getBoolean(key:String,fallback:Boolean)=data[key]?:fallback;fun edit()=Editor(this);class Editor(val p:SharedPreferences){private val values=mutableMapOf<String,Boolean>();fun putBoolean(key:String,value:Boolean):Editor {values[key]=value;return this};fun commit():Boolean{p.data.putAll(values);p.commits++;return true}}}
class Intent(val action:String,val data:android.net.Uri)
