// Parse a C header into the program's data types and print every struct's size and offsets.
// @category RE-docs
import ghidra.app.script.GhidraScript;
import ghidra.app.util.cparser.C.CParser;
import ghidra.program.model.data.*;
import java.nio.file.*;
import java.util.*;

public class ParseCHeader extends GhidraScript {
    @Override
    public void run() throws Exception {
        String path = getScriptArgs()[0];
        String src = new String(Files.readAllBytes(Paths.get(path)));
        src = src.replaceAll("(?m)^#include.*$", "");
        String pre = "typedef unsigned char uint8_t; typedef signed char int8_t; typedef unsigned short uint16_t;"
                + " typedef short int16_t; typedef unsigned int uint32_t; typedef int int32_t;"
                + " typedef unsigned long long uint64_t; typedef long long int64_t;\n";
        DataTypeManager dtm = currentProgram.getDataTypeManager();
        int tx = currentProgram.startTransaction("parse");
        try {
            CParser p = new CParser(dtm, true, null);
            p.parse(pre + src);
            List<String> out = new ArrayList<>();
            for (DataType dt : p.getComposites().values()) {
                if (!(dt instanceof Structure s)) continue;
                StringBuilder b = new StringBuilder("STRUCT " + s.getName() + " size=0x" + Integer.toHexString(s.getLength()));
                for (DataTypeComponent c : s.getDefinedComponents())
                    b.append(" ").append(c.getFieldName()).append("@0x").append(Integer.toHexString(c.getOffset()));
                out.add(b.toString());
            }
            for (DataType dt : p.getEnums().values()) out.add("ENUM " + dt.getName() + " size=" + dt.getLength());
            Collections.sort(out);
            out.forEach(this::println);
        } finally { currentProgram.endTransaction(tx, true); }
    }
}
