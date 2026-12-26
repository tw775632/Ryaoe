//3.32 通用滚轮骨架：纪念日（年月日）/ 提醒寄信（单列整点）/ 免打扰（两列整点）共用
//只做四件事：铺列、读下标、停下吸附、选中项变了回调；行高与容器高只在这里定一次，
//样式表通过 --wheel-row / --wheel-pad / --wheel-height 消费，别处不再写 44。
const WHEEL_ROW = 44;//一行 44px
const WHEEL_VISIBLE_ROWS = 5;//容器高 5 行：中间那一行就是选中项
const WHEEL_PAD_ROWS = (WHEEL_VISIBLE_ROWS - 1) / 2;//上下各垫 2 行，首尾也能停在中间
const WHEEL_SNAP_DELAY = 120;//停止滚动多少毫秒算「停下」：吸附与回调都在这一刻做

//把几何数值推给 CSS：滚轮相关的像素值全项目只有上面三行
(function syncWheelMetrics(){
    const root = document.documentElement.style;
    root.setProperty("--wheel-row", WHEEL_ROW + "px");
    root.setProperty("--wheel-pad", WHEEL_ROW * WHEEL_PAD_ROWS + "px");
    root.setProperty("--wheel-height", WHEEL_ROW * WHEEL_VISIBLE_ROWS + "px");
})();

//每列一份运行状态：wheelId -> { trackId, count, index, timer, onChange, bound }
const wheelColumns = {};

function wheelState(wheelId){
    if(!wheelColumns[wheelId]){
        wheelColumns[wheelId] = { trackId: "", count: 0, index: 0, timer: 0, onChange: null, bound: false };
    }
    return wheelColumns[wheelId];
}

//下标夹到 0…count-1：空列当 0
function wheelClampIndex(index, count){
    if(!count || count <= 0){
        return 0;
    }
    return Math.min(count - 1, Math.max(0, index));
}

//把高亮切到 index：滚动中跟手更新，停下后再对一次
function wheelMarkActive(wheelId, index){
    const track = document.getElementById(wheelState(wheelId).trackId);
    if(!track){
        return;
    }
    Array.prototype.forEach.call(track.children, function(row, i){
        row.classList.toggle("active", i === index);
    });
}

//读：scrollTop ÷ 行高四舍五入就是停在中间的那一项（吸附后正好是整数行）
//count 不传就用这一列上次铺进去的行数
function wheelIndex(wheelId, count){
    const wheel = document.getElementById(wheelId);
    const total = count || wheelState(wheelId).count;
    if(!wheel || !total){
        return 0;
    }
    return wheelClampIndex(Math.round(wheel.scrollTop / WHEEL_ROW), total);
}

//停下：先对齐到整行，再切高亮；选中项真的变了才回调一次
function wheelSettle(wheelId){
    const state = wheelState(wheelId);
    const wheel = document.getElementById(wheelId);
    if(!wheel){
        return;
    }
    const index = wheelIndex(wheelId, state.count);
    const top = index * WHEEL_ROW;
    if(Math.abs(wheel.scrollTop - top) > 0.5){
        wheel.scrollTop = top;//吸附：差得超过半像素才回写，免得和浏览器的 scroll-snap 互顶
    }
    wheelMarkActive(wheelId, index);
    if(index === state.index){
        return;
    }
    state.index = index;
    if(typeof state.onChange === "function"){
        state.onChange(index);//停稳且值变了：纪念日重建日列靠这个
    }
}

function wheelOnScroll(wheelId){
    const state = wheelState(wheelId);
    wheelMarkActive(wheelId, wheelIndex(wheelId, state.count));//滚动中先跟手高亮
    if(state.timer){
        clearTimeout(state.timer);
    }
    state.timer = setTimeout(function(){
        state.timer = 0;
        wheelSettle(wheelId);
    }, WHEEL_SNAP_DELAY);
}

//滚动监听每列只绑一次：反复铺列不会叠加处理函数
function wheelBindScroll(wheelId){
    const wheel = document.getElementById(wheelId);
    const state = wheelState(wheelId);
    if(!wheel || state.bound){
        return;
    }
    state.bound = true;
    wheel.addEventListener("scroll", function(){
        wheelOnScroll(wheelId);
    });
}

//铺一列：texts 是每行的文本，activeIndex 是选中项（0 起），onChange 只在停下且值变了时调用
//调用前弹窗（或滚轮区）必须已经显示：display:none 下写 scrollTop 不生效
function wheelFill(wheelId, trackId, texts, activeIndex, onChange){
    const wheel = document.getElementById(wheelId);
    const track = document.getElementById(trackId);
    if(!wheel || !track){
        return;
    }
    const state = wheelState(wheelId);
    const index = wheelClampIndex(activeIndex || 0, texts.length);
    state.trackId = trackId;
    state.count = texts.length;
    state.index = index;//初始值不算「变化」，铺列时不会触发 onChange
    state.onChange = onChange || null;
    if(state.timer){
        clearTimeout(state.timer);
        state.timer = 0;
    }
    track.innerHTML = "";
    texts.forEach(function(text){
        const row = document.createElement("div");
        row.className = "wheelItem";
        row.textContent = text;
        track.appendChild(row);
    });
    wheelBindScroll(wheelId);
    void wheel.offsetHeight;//先让布版生效，再写 scrollTop，避免滚不到位
    wheel.scrollTop = index * WHEEL_ROW;//选中项正好落在中间高亮带
    wheelMarkActive(wheelId, index);
}
